import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Platform } from 'react-native';
import { mediaService } from '@/services/media.service';
import { apiService } from '@/api/client';
import { rasterizeSignaturePathsToPngDataUrl } from '@/utils/signaturePng';
import i18n from '@/i18n';

describe('mediaService & signaturePng rasterizer', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    (Platform as any).OS = 'android';
    await i18n.changeLanguage('vi');
  });

  it('rasterizes SVG signature strokes into a valid PNG data URL with PNG magic bytes', () => {
    const dataUrl = rasterizeSignaturePathsToPngDataUrl('M 10 20 L 80 60 L 140 30', 200, 100);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);

    const bytes = Buffer.from(dataUrl.replace('data:image/png;base64,', ''), 'base64');
    // PNG magic header: 89 50 4E 47 0D 0A 1A 0A
    expect(Array.from(bytes.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // Width = 200, Height = 100 in IHDR chunk
    expect(bytes.readUInt32BE(16)).toBe(200);
    expect(bytes.readUInt32BE(20)).toBe(100);
  });

  it('clamps extreme canvas dimensions to [60..800] x [40..400]', () => {
    const small = rasterizeSignaturePathsToPngDataUrl('M 5 5 L 15 15', 10, 10);
    const smallBytes = Buffer.from(small.replace('data:image/png;base64,', ''), 'base64');
    expect(smallBytes.readUInt32BE(16)).toBe(60);
    expect(smallBytes.readUInt32BE(20)).toBe(40);

    const large = rasterizeSignaturePathsToPngDataUrl('M 5 5', 2000, 1000);
    const largeBytes = Buffer.from(large.replace('data:image/png;base64,', ''), 'base64');
    expect(largeBytes.readUInt32BE(16)).toBe(800);
    expect(largeBytes.readUInt32BE(20)).toBe(400);
  });

  it('uploadMedia uses Axios multipart (not Expo fetch), retries once on 503, upgrades http URL, and normalizes non-Cloudinary URL', async () => {
    const postSpy = vi
      .spyOn(apiService, 'post')
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
      .mockResolvedValueOnce({
        success: true,
        data: { url: 'http://res.cloudinary.com/demo/image/upload/v1/a.jpg', mediaType: 0 },
      } as any)
      .mockResolvedValueOnce({
        success: true,
        data: { url: 'https://images.unsplash.com/photo-1', publicId: 'scene_42', mediaType: 0 },
      } as any);

    const secureUrl = await mediaService.uploadMedia({ uri: 'file:///photo.jpg' });
    expect(secureUrl).toBe('https://res.cloudinary.com/demo/image/upload/v1/a.jpg');
    expect(postSpy).toHaveBeenCalledTimes(2);
    expect(postSpy.mock.calls[0][2]).toEqual(
      expect.objectContaining({
        headers: { 'Content-Type': 'multipart/form-data' },
      }),
    );

    const normalized = await mediaService.uploadMedia({ uri: 'file:///photo2.jpg' });
    expect(normalized).toBe('https://res.cloudinary.com/dignpno2i/image/upload/scene_42.jpg');
  });

  it('uploadSignature converts raw SVG path to PNG and uploads via /api/media/upload (TC_F4_O07)', async () => {
    const uploadAssetSpy = vi.spyOn(mediaService, 'uploadMediaAsset').mockResolvedValueOnce({
      url: 'http://res.cloudinary.com/demo/image/upload/sig_1.png',
    });

    const url = await mediaService.uploadSignature('M 12 12 L 90 45');
    expect(url).toBe('https://res.cloudinary.com/demo/image/upload/sig_1.png');
    expect(uploadAssetSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        uri: expect.stringMatching(/^data:image\/png;base64,/),
        mimeType: 'image/png',
      }),
    );
  });

  it('uploadSignature rejects empty signature input', async () => {
    await expect(mediaService.uploadSignature('   ')).rejects.toThrow('Chưa có dữ liệu chữ ký.');
  });

  it('uploadAudioAttachment uploads wav/m4a and returns uploadToken for SOS payload (TC_SOS_007)', async () => {
    const uploadSpy = vi.spyOn(mediaService, 'uploadMediaAsset').mockResolvedValueOnce({
      url: 'https://res.cloudinary.com/demo/video/authenticated/a.wav',
      uploadToken: 'audio-tok-xyz',
    });

    const attachment = await mediaService.uploadAudioAttachment({
      uri: 'file:///rec.wav',
      mimeType: 'audio/wav',
    });

    expect(attachment).toEqual({ uploadToken: 'audio-tok-xyz' });
    expect(uploadSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        fileName: expect.stringMatching(/\.wav$/),
        mimeType: 'audio/wav',
      }),
    );
  });

  it('uploadAudioAttachment throws when server omits uploadToken', async () => {
    vi.spyOn(mediaService, 'uploadMediaAsset').mockResolvedValueOnce({
      url: 'https://res.cloudinary.com/demo/video/authenticated/a.m4a',
    });

    await expect(mediaService.uploadAudioAttachment({ uri: 'file:///rec.m4a' })).rejects.toThrow(
      'Máy chủ không cấp được mã xác nhận tệp ghi âm.',
    );
  });

  it('getAudioPreviewUrl requests temporary playback URL and throws on failure', async () => {
    vi.spyOn(apiService, 'post')
      .mockResolvedValueOnce({
        success: true,
        data: { url: 'https://cdn.test/preview.m4a', expiresAt: '2026-12-03T10:05:00Z' },
      } as any)
      .mockResolvedValueOnce({ success: false } as any);

    const preview = await mediaService.getAudioPreviewUrl('tok-1');
    expect(preview.url).toBe('https://cdn.test/preview.m4a');

    await expect(mediaService.getAudioPreviewUrl('tok-bad')).rejects.toThrow();
  });
});
