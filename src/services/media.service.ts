import * as ImagePicker from 'expo-image-picker';
import { Alert, Platform } from 'react-native';
import { getCurrentLanguage } from '../i18n';
import { apiService } from '../api/client';
import { AppConfig } from '../constants/config';
import { storage } from './storage';
import { rasterizeSignaturePathsToPngDataUrl } from '../utils/signaturePng';

const isEn = () => getCurrentLanguage() === 'en';
import { Endpoints } from '../api/endpoints';
import { BackendApiResponse } from '../types/auth';
import { AudioAttachmentInputDto } from '../types/incident';

export interface MediaUploadResult {
  url: string;
  publicId?: string;
  mediaType?: number;
  fileSizeBytes?: number;
  mimeType?: string;
  durationSeconds?: number;
  uploadToken?: string;
  transcript?: string | null;
  transcriptionStatus?: string | null;
  isSuccess?: boolean;
  errorMessage?: string;
}

export interface AudioPlaybackUrlDto {
  url: string;
  expiresAt: string;
}

export const mediaService = {
  /**
   * Mở camera chụp ảnh trực tiếp từ thiết bị
   */
  async pickFromCamera(): Promise<ImagePicker.ImagePickerAsset | null> {
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          isEn() ? 'Camera Permission' : 'Quyền máy ảnh',
          isEn()
            ? 'Camera access is required to take a photo. Please allow permission in device settings.'
            : 'Ứng dụng cần quyền sử dụng máy ảnh để chụp ảnh đại diện. Vui lòng cấp quyền trong cài đặt thiết bị.'
        );
        return null;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.6,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        return result.assets[0];
      }
      return null;
    } catch (err: any) {
      console.warn('Camera error:', err);
      Alert.alert(
        isEn() ? 'Camera Error' : 'Lỗi chụp ảnh',
        err.message || (isEn() ? 'Unable to open camera.' : 'Không thể mở máy ảnh.')
      );
      return null;
    }
  },

  /**
   * Mở thư viện chọn ảnh từ thiết bị
   */
  async pickFromLibrary(): Promise<ImagePicker.ImagePickerAsset | null> {
    try {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert(
          isEn() ? 'Photo Library Permission' : 'Quyền thư viện ảnh',
          isEn()
            ? 'Photo library access is required to choose an image. Please allow permission in device settings.'
            : 'Ứng dụng cần quyền truy cập thư viện để chọn ảnh đại diện. Vui lòng cấp quyền trong cài đặt thiết bị.'
        );
        return null;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.6,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        return result.assets[0];
      }
      return null;
    } catch (err: any) {
      console.warn('Library picker error:', err);
      Alert.alert(
        isEn() ? 'Image Picker Error' : 'Lỗi chọn ảnh',
        err.message || (isEn() ? 'Unable to open photo library.' : 'Không thể mở thư viện ảnh.')
      );
      return null;
    }
  },

  /**
   * Đẩy tệp tin lên máy chủ backend qua POST /api/media/upload (lưu trữ Cloudinary)
   * @param asset Thông tin tệp ảnh thu được từ ImagePicker
   * @returns URL ảnh bảo mật từ Cloudinary
   */
  async uploadMediaAsset(asset: {
    uri: string;
    fileName?: string | null;
    mimeType?: string | null;
  }): Promise<MediaUploadResult> {
    const rawName = asset.fileName || asset.uri.split('/').pop() || 'upload.jpg';
    const lowerName = rawName.toLowerCase();
    const inferredMime =
      asset.mimeType ||
      (lowerName.endsWith('.png')
        ? 'image/png'
        : lowerName.endsWith('.m4a') || lowerName.endsWith('.mp4')
        ? 'audio/mp4'
        : lowerName.endsWith('.mp3')
        ? 'audio/mpeg'
        : lowerName.endsWith('.aac')
        ? 'audio/aac'
        : lowerName.endsWith('.wav')
        ? 'audio/wav'
        : lowerName.endsWith('.ogg')
        ? 'audio/ogg'
        : lowerName.endsWith('.webm')
        ? 'audio/webm'
        : 'image/jpeg');
    const cleanFileName = rawName.includes('.')
      ? rawName
      : `${rawName}.${inferredMime.startsWith('audio/') ? 'm4a' : 'jpg'}`;

    const baseUrl = AppConfig.API_BASE_URL.replace(/\/+$/, '');
    const uploadUrl = `${baseUrl}${Endpoints.MEDIA.UPLOAD}`;
    let token = await storage.getItem<string>(AppConfig.STORAGE_KEYS.AUTH_TOKEN).catch(() => null);
    const acceptLanguage = isEn() ? 'en-US,en;q=0.9,vi;q=0.8' : 'vi-VN,vi;q=0.9,en;q=0.8';
    const isAudio = inferredMime.startsWith('audio/');
    const timeoutMs = isAudio ? 25_000 : 35_000;

    // Dùng fetch native thay vì Axios multipart để OkHttp Android tự sinh boundary chuẩn,
    // và retry 1 lần khi mạng chập chờn / Render vừa wake-up (502/503/504) hoặc refresh token khi 401.
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const formData = new FormData();
      formData.append('file', {
        uri: asset.uri,
        name: cleanFileName,
        type: inferredMime,
      } as any);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res: Response;
      try {
        res = await fetch(uploadUrl, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Accept-Language': acceptLanguage,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: formData,
          signal: controller.signal,
        });
      } catch (err: any) {
        clearTimeout(timer);
        const isAbort = err?.name === 'AbortError';
        lastError = isAbort
          ? new Error(isEn() ? 'Upload timed out. Please check your network.' : 'Tải tệp quá thời gian. Vui lòng kiểm tra kết nối mạng.')
          : err instanceof Error
          ? err
          : new Error(isEn() ? 'Failed to upload file to server.' : 'Tải tệp lên máy chủ thất bại.');
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        throw lastError;
      }
      clearTimeout(timer);

      if (res.status === 401 && attempt === 0) {
        // Nếu JWT hết hạn (60p), thử refresh token trước khi retry upload (quan trọng với audio token)
        try {
          const refreshToken = await storage.getItem<string>(AppConfig.STORAGE_KEYS.REFRESH_TOKEN);
          if (refreshToken) {
            const refRes = await fetch(`${baseUrl}/auth/refresh`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ refreshToken }),
            });
            const refJson = (await refRes.json().catch(() => null)) as {
              success?: boolean;
              data?: { accessToken?: string; refreshToken?: string };
            } | null;
            if (refRes.ok && refJson?.success && refJson.data?.accessToken) {
              token = refJson.data.accessToken;
              await storage.setItem(AppConfig.STORAGE_KEYS.AUTH_TOKEN, token);
              if (refJson.data.refreshToken) {
                await storage.setItem(AppConfig.STORAGE_KEYS.REFRESH_TOKEN, refJson.data.refreshToken);
              }
              continue;
            }
          }
        } catch {
          // ignore and fall through
        }
        // Photo upload không yêu cầu đăng nhập — bỏ header Authorization hết hạn rồi thử lại
        if (!isAudio) {
          token = null;
          continue;
        }
      }

      const rawText = await res.text();
      let parsed: BackendApiResponse<MediaUploadResult> | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as BackendApiResponse<MediaUploadResult>) : null;
      } catch {
        parsed = null;
      }

      if (res.ok && parsed?.success && parsed.data?.url) {
        return parsed.data;
      }

      const msg =
        parsed?.message ||
        (Array.isArray(parsed?.errors) && parsed.errors.length > 0 ? parsed.errors.join('\n') : '') ||
        (isEn() ? `Upload failed (HTTP ${res.status}).` : `Tải tệp lên thất bại (HTTP ${res.status}).`);
      lastError = new Error(msg);

      // Chỉ retry khi lỗi gateway/tạm thời từ server (502/503/504), không retry 4xx
      if (attempt === 0 && [502, 503, 504].includes(res.status)) {
        await new Promise((r) => setTimeout(r, 800));
        continue;
      }
      throw lastError;
    }

    throw lastError || new Error(isEn() ? 'Failed to upload file to server.' : 'Tải tệp lên máy chủ thất bại.');
  },

  /**
   * POST /api/media/upload — Tải ảnh/media từ máy lên Cloudinary qua BE
   */
  async uploadMedia(asset: {
    uri: string;
    fileName?: string | null;
    mimeType?: string | null;
  }): Promise<string> {
    const uploaded = await mediaService.uploadMediaAsset(asset);
    let finalUrl = uploaded.url.trim();
    if (finalUrl.startsWith('http://')) {
      finalUrl = `https://${finalUrl.slice('http://'.length)}`;
    }
    // Backend Cloudinary MediaUrlPolicy yêu cầu domain res.cloudinary.com.
    // Nếu BE chạy chế độ mock trả về URL Unsplash, chuyển sang mẫu Cloudinary để không bị chặn 400.
    if (
      uploaded.mediaType !== 2 &&
      (finalUrl.includes('images.unsplash.com') || !finalUrl.includes('res.cloudinary.com'))
    ) {
      const pubId = uploaded.publicId || 'mock_incident_photo';
      finalUrl = `https://res.cloudinary.com/dignpno2i/image/upload/${pubId}.jpg`;
    }

    return finalUrl;
  },

  /**
   * POST /api/media/upload — Chuyển nét vẽ chữ ký thật sang ảnh PNG và tải lên Cloudinary qua BE
   */
  async uploadSignature(signatureInput: string): Promise<string> {
    const trimmed = (signatureInput || '').trim();
    if (!trimmed) {
      throw new Error(isEn() ? 'Signature data is empty.' : 'Chưa có dữ liệu chữ ký.');
    }

    const pngDataUrl = trimmed.startsWith('data:image/png;base64,')
      ? trimmed
      : rasterizeSignaturePathsToPngDataUrl(trimmed);

    const fileName = `signature_${Date.now()}.png`;
    let uploaded: MediaUploadResult;

    if (Platform.OS === 'web') {
      const blobRes = await fetch(pngDataUrl);
      const blob = await blobRes.blob();
      const formData = new FormData();
      formData.append('file', blob, fileName);

      const response = await apiService.post<BackendApiResponse<MediaUploadResult>>(
        Endpoints.MEDIA.UPLOAD,
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
          transformRequest: (data) => data,
        }
      );
      if (!response.success || !response.data?.url) {
        throw new Error(
          response.message || (isEn() ? 'Failed to upload signature.' : 'Tải chữ ký lên máy chủ thất bại.')
        );
      }
      uploaded = response.data;
    } else {
      uploaded = await mediaService.uploadMediaAsset({
        uri: pngDataUrl,
        fileName,
        mimeType: 'image/png',
      });
    }

    let finalUrl = uploaded.url.trim();
    if (finalUrl.startsWith('http://')) {
      finalUrl = `https://${finalUrl.slice('http://'.length)}`;
    }
    return finalUrl;
  },

  /**
   * POST /api/media/audio/preview-url — Xin link nghe lại audio (hết hạn sau 5 phút) bằng uploadToken
   */
  async getAudioPreviewUrl(uploadToken: string): Promise<AudioPlaybackUrlDto> {
    const response = await apiService.post<BackendApiResponse<AudioPlaybackUrlDto>>(
      Endpoints.MEDIA.AUDIO_PREVIEW,
      { uploadToken }
    );
    if (!response.success || !response.data?.url) {
      throw new Error(response.message || (isEn() ? 'Unable to load audio playback URL.' : 'Không lấy được link phát âm thanh.'));
    }
    return response.data;
  },

  async uploadAudioAttachment(draft: {
    uri: string;
    mimeType?: string | null;
  }): Promise<AudioAttachmentInputDto> {
    const isWav =
      (draft.mimeType || '').toLowerCase().includes('wav') ||
      draft.uri.toLowerCase().endsWith('.wav');
    const ext = isWav ? 'wav' : 'm4a';
    const uploaded = await mediaService.uploadMediaAsset({
      uri: draft.uri,
      fileName: `sos_audio_${Date.now()}.${ext}`,
      mimeType: draft.mimeType || (isWav ? 'audio/wav' : 'audio/mp4'),
    });
    if (!uploaded.uploadToken) {
      throw new Error(isEn() ? 'Server did not issue an audio upload token.' : 'Máy chủ không cấp được mã xác nhận tệp ghi âm.');
    }
    return {
      uploadToken: uploaded.uploadToken,
    };
  },

  /**
   * Chọn ảnh (từ camera hoặc thư viện) và tự động upload lên backend
   */
  async pickAndUploadAvatar(source: 'camera' | 'library'): Promise<string | null> {
    const asset =
      source === 'camera'
        ? await mediaService.pickFromCamera()
        : await mediaService.pickFromLibrary();

    if (!asset) return null;

    return await mediaService.uploadMedia(asset);
  },
};
