import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Animated,
  Easing,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useNavigation, useIsFocused } from '@react-navigation/native';
import { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import {
  MapPin,
  Sparkles,
  Navigation as NavigationIcon,
  RotateCcw,
} from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { ScreenContainer } from '../../components/layout/ScreenContainer';
import {
  SosPulseButton,
  SosSuccessModal,
  SosConfirmModal,
  OutOfServiceAreaModal,
  SosCameraModal,
  SosCameraCaptureResult,
  PendingAudioDraft,
} from '../../components/citizen';
import { MainTabParamList } from '../../navigation/types';
import { useResponsive } from '../../utils/responsive';
import { incidentService } from '../../services/incident.service';
import { mapboxService } from '../../services/mapbox.service';
import { mediaService } from '../../services/media.service';
import { IncidentResponseDto } from '../../types/incident';
import { useProfileStore } from '../../store/useProfileStore';
import { useAppStore } from '../../store/useAppStore';
import { useLocationStore } from '../../store/useLocationStore';
import { storage } from '../../services/storage';
import { requireSosAuth } from '../../utils/sosAuth';
import { mobileIncidentHub, MobileHubEvents } from '../../services/signalr.service';

type HomeScreenNavigationProp = BottomTabNavigationProp<MainTabParamList, 'HomeTab'>;

export const HomeScreen: React.FC = () => {
  const navigation = useNavigation<HomeScreenNavigationProp>();
  const isFocused = useIsFocused();
  const { t, i18n } = useTranslation();
  const currentLang = i18n.language?.startsWith('vi') ? 'vi' : 'en';
  const { isSmallDevice, isShortScreen, moderateScale, fontScale } = useResponsive();
  const headerIconSize = isSmallDevice ? 18 : 20;

  const { profile } = useProfileStore();
  const { user, isAuthenticated } = useAppStore();

  // Global Shared GPS Location State
  const {
    coords,
    address,
    isCustomLocation,
    isFetchingLocation: isRefreshingGps,
    refreshLocation,
    resetToGps,
  } = useLocationStore();

  const displayAddress =
    address === 'Đang xác định vị trí...'
      ? t('common.locating', 'Đang xác định vị trí...')
      : address;

  // Modals & triggers state
  const [isSosCameraVisible, setIsSosCameraVisible] = useState(false);
  const [isSosSuccessModalVisible, setIsSosSuccessModalVisible] = useState(false);
  const [isSosConfirmModalVisible, setIsSosConfirmModalVisible] = useState(false);
  const [pendingSosAsset, setPendingSosAsset] = useState<any | null>(null);
  const [pendingSosAudio, setPendingSosAudio] = useState<PendingAudioDraft | null>(null);
  const [activeIncident, setActiveIncident] = useState<IncidentResponseDto | null>(null);
  const [isSendingSos, setIsSendingSos] = useState(false);
  const [isCheckingSos, setIsCheckingSos] = useState(false);
  const [sosSendingLoadingText, setSosSendingLoadingText] = useState('');
  const [isSosPressing, setIsSosPressing] = useState(false);
  const isMountedRef = useRef(true);
  const isTriggeringSosRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Immediately abort and dismiss all SOS modals if the user logs out mid-flow
  useEffect(() => {
    if (!isAuthenticated) {
      isTriggeringSosRef.current = false;
      setIsCheckingSos(false);
      setIsSosCameraVisible(false);
      setIsSosConfirmModalVisible(false);
      setIsSosSuccessModalVisible(false);
      setOutOfAreaInfo({ visible: false });
      setPendingSosAsset(null);
      setPendingSosAudio(null);
    }
  }, [isAuthenticated]);
  const [outOfAreaInfo, setOutOfAreaInfo] = useState<{
    visible: boolean;
    areaName?: string | null;
    radiusKm?: number;
    distanceOutsideKm?: number;
    latitude?: number;
    longitude?: number;
  }>({ visible: false });

  // Green GPS accuracy pulsing dot animation (chỉ chạy khi đang đứng ở tab Home để tránh tốn GPU/UI thread trên tab Bản đồ)
  const gpsPulseAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!isFocused || isCustomLocation) {
      gpsPulseAnim.setValue(1);
      return;
    }
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(gpsPulseAnim, {
          toValue: 1.5,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(gpsPulseAnim, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [isFocused, isCustomLocation]);

  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const lastReportedAtRef = useRef<number | null>(null);

  // Fetch real GPS on mount (shared with Map screen) & sync cooldown without polling AsyncStorage every second
  useEffect(() => {
    refreshLocation();

    const computeRemaining = () => {
      const cooldownMs = incidentService.getCachedReportCooldownMs();
      const last = lastReportedAtRef.current;
      if (cooldownMs <= 0 || !last) {
        setCooldownSeconds(0);
        return;
      }
      const diff = Date.now() - last;
      setCooldownSeconds(diff < cooldownMs ? Math.ceil((cooldownMs - diff) / 1000) : 0);
    };

    const syncCooldownFromStorage = async () => {
      const cooldownKey = user?.id ? `LAST_SOS_REPORTED_AT_${user.id}` : 'LAST_SOS_REPORTED_AT';
      const last = await storage.getItem<number>(cooldownKey);
      lastReportedAtRef.current = last ? Number(last) : null;
      computeRemaining();
    };

    incidentService.getReportCooldownMs().then(computeRemaining).catch(() => { });
    incidentService.getServiceArea().catch(() => { });
    syncCooldownFromStorage();
    const unsubFocus = navigation.addListener('focus', () => {
      syncCooldownFromStorage();
    });

    const unsubSettings = mobileIncidentHub.on(MobileHubEvents.ReceiveSettingsChanged, (evt: any) => {
      if (String(evt?.key ?? '').toLowerCase() !== 'citizenincidentalerts') return;
      incidentService.getReportCooldownMs(true).then(computeRemaining).catch(() => { });
    });
    return () => {
      unsubFocus();
      unsubSettings();
    };
  }, [user?.id, navigation]);

  // Only tick once per second while an active cooldown countdown is visible
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = setTimeout(() => {
      const cooldownMs = incidentService.getCachedReportCooldownMs();
      const last = lastReportedAtRef.current;
      if (cooldownMs <= 0 || !last) {
        setCooldownSeconds(0);
        return;
      }
      const diff = Date.now() - last;
      setCooldownSeconds(diff < cooldownMs ? Math.ceil((cooldownMs - diff) / 1000) : 0);
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldownSeconds]);

  const handleRefreshGps = () => {
    refreshLocation(true);
  };

  const recordIncidentId = async (id: string, incident?: IncidentResponseDto) => {
    try {
      const existing = (await storage.getItem<string[]>('MY_REPORTED_INCIDENT_IDS')) || [];
      if (!existing.includes(id)) {
        await storage.setItem('MY_REPORTED_INCIDENT_IDS', [id, ...existing]);
      }
      if (incident) {
        const cached = (await storage.getItem<IncidentResponseDto[]>('MY_REPORTED_INCIDENTS_CACHE')) || [];
        await storage.setItem('MY_REPORTED_INCIDENTS_CACHE', [incident, ...cached.filter((x) => x.id !== id)]);
      }
    } catch {
      // ignore
    }
  };

  const handleCancelIncident = async (incidentId: string) => {
    try {
      // Remove from local storage list & cache
      const existing = (await storage.getItem<string[]>('MY_REPORTED_INCIDENT_IDS')) || [];
      await storage.setItem(
        'MY_REPORTED_INCIDENT_IDS',
        existing.filter((id) => id !== incidentId)
      );
      const cached = (await storage.getItem<any[]>('MY_REPORTED_INCIDENTS_CACHE')) || [];
      await storage.setItem(
        'MY_REPORTED_INCIDENTS_CACHE',
        cached.filter((x: any) => x.id !== incidentId)
      );

      const cancelled = (await storage.getItem<string[]>('CANCELLED_INCIDENT_IDS')) || [];
      if (!cancelled.includes(incidentId)) {
        await storage.setItem('CANCELLED_INCIDENT_IDS', [incidentId, ...cancelled]);
      }

      // Call backend cancel API if authenticated
      try {
        await incidentService.cancelIncident(
          incidentId,
          currentLang === 'en' ? 'Citizen accidentally pressed SOS button' : 'Người dân bấm nhầm nút SOS'
        );
      } catch {
        // Ghi chú: BE yêu cầu quyền xác thực khi hủy sự cố, phía client đã dọn dẹp local state
      }

      setIsSosSuccessModalVisible(false);
      setActiveIncident(null);
      const cooldownKey = user?.id ? `LAST_SOS_REPORTED_AT_${user.id}` : 'LAST_SOS_REPORTED_AT';
      await storage.removeItem(cooldownKey);
      await storage.removeItem('LAST_SOS_REPORTED_AT');
      lastReportedAtRef.current = null;
      setCooldownSeconds(0);
      Alert.alert(
        currentLang === 'en' ? 'Alert Cancelled' : 'Đã Hủy Báo Động',
        currentLang === 'en' ? 'The SOS signal has been successfully cancelled.' : 'Tín hiệu SOS đã được hủy bỏ thành công.'
      );
    } catch {
      setIsSosSuccessModalVisible(false);
      setActiveIncident(null);
    }
  };

  // When SOS pulse button is held for 2s: require login, check service area, then open camera with crop, then open confirm modal
  const handleSosTriggered = async () => {
    if (isTriggeringSosRef.current || isSendingSos) return;
    if (!requireSosAuth(isAuthenticated, navigation as any, t)) return;
    if (cooldownSeconds > 0) {
      const m = Math.floor(cooldownSeconds / 60);
      const s = cooldownSeconds % 60;
      Alert.alert(
        currentLang === 'en' ? 'Please Wait' : 'Vui Lòng Chờ',
        currentLang === 'en'
          ? `You already sent an SOS request currently in progress. Please wait ${m}:${s < 10 ? '0' : ''}${s} before sending again.`
          : `Bạn vừa gửi một yêu cầu cứu hộ đang được xử lý. Vui lòng chờ ${m}:${s < 10 ? '0' : ''}${s} trước khi gửi lại.`
      );
      return;
    }
    isTriggeringSosRef.current = true;
    setSosSendingLoadingText(
      currentLang === 'en' ? 'Verifying GPS & rescue service area...' : 'Đang kiểm tra vị trí & phạm vi cứu hộ...'
    );
    setIsCheckingSos(true);
    try {
      const loc = await useLocationStore.getState().refreshLocation(false);
      if (!isMountedRef.current || !useAppStore.getState().isAuthenticated) return;
      const areaCheck = await incidentService.checkOutsideServiceArea(loc.latitude, loc.longitude);
      if (!isMountedRef.current || !useAppStore.getState().isAuthenticated) return;
      if (areaCheck.isOutside) {
        setOutOfAreaInfo({
          visible: true,
          areaName: areaCheck.area?.name,
          radiusKm: areaCheck.area?.radiusKm,
          distanceOutsideKm: areaCheck.distanceOutsideKm,
          latitude: loc.latitude,
          longitude: loc.longitude,
        });
        return;
      }

      setIsSosCameraVisible(true);
    } catch {
      if (isMountedRef.current && useAppStore.getState().isAuthenticated) {
        setIsSosConfirmModalVisible(true);
      }
    } finally {
      isTriggeringSosRef.current = false;
      if (isMountedRef.current) setIsCheckingSos(false);
    }
  };

  const handleCameraCaptured = (result: SosCameraCaptureResult) => {
    setIsSosCameraVisible(false);
    if (result.photoAsset) {
      setPendingSosAsset(result.photoAsset);
    }
    if (result.audioUri || result.transcript) {
      setPendingSosAudio({
        uri: result.audioUri || '',
        durationSeconds: result.audioDurationSeconds || 1,
        mimeType: result.audioMimeType || 'audio/mp4',
        transcript: result.transcript || pendingSosAudio?.transcript || '',
      });
    }
    setIsSosConfirmModalVisible(true);
  };

  const handleRetakePhotoInConfirm = () => {
    setIsSosConfirmModalVisible(false);
    setIsSosCameraVisible(true);
  };

  const handlePickLibraryInConfirm = async () => {
    try {
      const asset = await mediaService.pickFromLibrary();
      if (asset) setPendingSosAsset(asset);
    } catch {
      // ignore
    }
  };

  const handleConfirmSosDispatch = async (
    note: string,
    eventType?: 'FireExplosion' | 'TrafficAccident',
    customLocation?: { address: string; latitude: number; longitude: number },
    submittedAudio?: PendingAudioDraft | null
  ) => {
    if (!requireSosAuth(isAuthenticated, navigation as any, t)) return;
    if (!pendingSosAsset) {
      Alert.alert(
        currentLang === 'en' ? 'Scene Photo Required' : 'Bắt buộc có ảnh hiện trường',
        currentLang === 'en'
          ? 'Please capture or pick a scene photo before sending SOS.'
          : 'Vui lòng chụp hoặc chọn ảnh hiện trường trước khi gửi SOS.'
      );
      return;
    }
    setIsSosConfirmModalVisible(false);
    setIsSendingSos(true);
    setSosSendingLoadingText(currentLang === 'en' ? 'Verifying rescue service area...' : 'Đang xác thực phạm vi cứu hộ...');
    try {
      let loc: { latitude: number; longitude: number; address: string };
      if (customLocation && customLocation.latitude !== 0 && customLocation.longitude !== 0) {
        loc = customLocation;
        useLocationStore.getState().setLocation(
          customLocation.latitude,
          customLocation.longitude,
          customLocation.address,
          true
        );
      } else {
        loc = await useLocationStore.getState().refreshLocation(false);
      }
      const areaCheck = await incidentService.checkOutsideServiceArea(loc.latitude, loc.longitude);
      if (areaCheck.isOutside) {
        setIsSendingSos(false);
        setOutOfAreaInfo({
          visible: true,
          areaName: areaCheck.area?.name,
          radiusKm: areaCheck.area?.radiusKm,
          distanceOutsideKm: areaCheck.distanceOutsideKm,
          latitude: loc.latitude,
          longitude: loc.longitude,
        });
        return;
      }

      const activeAudio = submittedAudio ?? pendingSosAudio;
      if (pendingSosAsset || activeAudio?.uri) {
        setSosSendingLoadingText(
          pendingSosAsset && activeAudio?.uri
            ? (currentLang === 'en' ? 'Uploading scene photo & audio...' : 'Đang tải ảnh & ghi âm hiện trường lên...')
            : pendingSosAsset
              ? (currentLang === 'en' ? 'Uploading scene photo...' : 'Đang tải ảnh hiện trường lên...')
              : (currentLang === 'en' ? 'Uploading scene audio...' : 'Đang tải ghi âm hiện trường lên...')
        );
      }

      // Tải ảnh bắt buộc trước để không chia băng thông upload trên mạng di động; audio tùy chọn tải sau
      const uploadedPhotoUrl = await mediaService.uploadMedia(pendingSosAsset);
      if (!uploadedPhotoUrl) {
        throw new Error(
          currentLang === 'en'
            ? 'Failed to upload required scene photo.'
            : 'Không thể tải ảnh hiện trường bắt buộc lên hệ thống.'
        );
      }
      const uploadedAudio = activeAudio?.uri
        ? await mediaService.uploadAudioAttachment(activeAudio).catch((err) => {
            console.warn('Optional SOS audio upload skipped:', err?.message);
            return null;
          })
        : null;
      const mediaUrls: string[] = [uploadedPhotoUrl];
      const audioAttachments = uploadedAudio ? [uploadedAudio] : [];

      setSosSendingLoadingText(
        currentLang === 'en'
          ? 'Connecting to dispatch center & activating rescue...'
          : 'Đang kết nối trung tâm & kích hoạt điều phối cứu hộ...'
      );

      const rawPhone = (user?.phone || profile.phoneNumber || '').trim().replace(/[\s.-]/g, '');
      const validPhone = /^(0|\+84)[35789][0-9]{8}$/.test(rawPhone) ? rawPhone : undefined;

      const resolvedAddress = await mapboxService.resolveReadableAddress(
        loc.latitude,
        loc.longitude,
        loc.address
      );

      const created = await incidentService.createIncident({
        title: t('sos.emergency_sos_title', 'Báo động SOS Khẩn cấp'),
        description: (note.trim() || t('sos.default_description', 'Người dân đè nút SOS 2s kích hoạt báo động khẩn cấp.')).slice(0, 4000),
        latitude: loc.latitude,
        longitude: loc.longitude,
        locationAddress: resolvedAddress,
        reporterName: user?.name || profile.fullName || (currentLang === 'en' ? 'SOS Citizen' : 'Công dân SOS'),
        reporterPhone: validPhone,
        mediaUrls,
        audioAttachments: audioAttachments.length > 0 ? audioAttachments : undefined,
        reportedEventType: eventType,
      });

      if (created.guestCancellationToken) {
        await storage.setItem('GUEST_CANCEL_TOKEN_' + created.id, created.guestCancellationToken);
      }

      setActiveIncident(created);
      await recordIncidentId(created.id, { ...created, reportedEventType: eventType } as any);
      const cooldownKey = user?.id ? `LAST_SOS_REPORTED_AT_${user.id}` : 'LAST_SOS_REPORTED_AT';
      const now = Date.now();
      lastReportedAtRef.current = now;
      await storage.setItem(cooldownKey, now);
      setCooldownSeconds(Math.ceil(incidentService.getCachedReportCooldownMs() / 1000));
      setPendingSosAsset(null);
      setPendingSosAudio(null);
      setIsSosSuccessModalVisible(true);
    } catch (err: any) {
      Alert.alert(
        currentLang === 'en' ? 'SOS Error' : 'Lỗi gửi SOS',
        err.message || (currentLang === 'en' ? 'Unable to send SOS alert.' : 'Không thể gửi báo động SOS.')
      );
    } finally {
      setIsSendingSos(false);
    }
  };

  return (
    <ScreenContainer
      backgroundColor="#F8FAFC"
      edges={['top', 'left', 'right']}
      style={[
        styles.container,
        { paddingHorizontal: moderateScale(isSmallDevice ? 12 : 16) },
      ]}
    >
      {/* 1. Header: Full-Width Prominent GPS Address Bar with Map Picker Shortcut */}
      <View style={styles.header}>
        <View style={styles.gpsPill}>
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => navigation.navigate('SafetyMapTab')}
            style={styles.gpsMainAction}
            accessible={true}
            accessibilityLabel={`${
              isCustomLocation
                ? (currentLang === 'en' ? 'Pinned location' : 'Vị trí đã ghim')
                : (currentLang === 'en' ? 'GPS location' : 'Vị trí GPS')
            }: ${displayAddress}. ${currentLang === 'en' ? 'Tap to open map' : 'Chạm để mở bản đồ'}`}
            accessibilityRole="button"
          >
            <View
              style={[
                styles.locationIconBox,
                isCustomLocation ? styles.locationIconBoxCustom : styles.locationIconBoxGps,
              ]}
            >
              {isCustomLocation ? (
                <MapPin size={17} color="#DC2626" />
              ) : (
                <>
                  <Animated.View
                    style={[
                      styles.gpsPulseRing,
                      { transform: [{ scale: gpsPulseAnim }] },
                    ]}
                  />
                  <NavigationIcon size={14} color="#16A34A" />
                </>
              )}
            </View>

            <View style={styles.addressInfoBlock}>
              <View style={styles.customBadgeRow}>
                <Text style={isCustomLocation ? styles.customBadgeText : styles.gpsBadgeText}>
                  {isCustomLocation
                    ? t('home.pinned_location_badge', 'VỊ TRÍ ĐÃ GHIM TRÊN BẢN ĐỒ')
                    : t('home.gps_location_badge', 'VỊ TRÍ GPS HIỆN TẠI')}
                </Text>
              </View>
              <Text
                style={[
                  styles.addressText,
                  {
                    fontSize: fontScale(isSmallDevice ? 11.5 : 12.5),
                    lineHeight: fontScale(isSmallDevice ? 17 : 19),
                  },
                ]}
                numberOfLines={2}
              >
                {displayAddress}
              </Text>
            </View>
          </TouchableOpacity>

          <View style={styles.gpsActionsDivider} />

          {isCustomLocation ? (
            <TouchableOpacity
              style={styles.gpsResetCircleBtn}
              onPress={() => resetToGps()}
              activeOpacity={0.7}
              accessible={true}
              accessibilityLabel={t('home.reset_gps_btn', 'GPS Gốc')}
            >
              {isRefreshingGps ? (
                <ActivityIndicator size="small" color="#0284C7" />
              ) : (
                <RotateCcw size={16} color="#0284C7" />
              )}
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.mapPickShortcutBtn}
              onPress={handleRefreshGps}
              activeOpacity={0.7}
              accessible={true}
              accessibilityLabel={t('home.refresh_gps_btn', 'Làm mới GPS')}
            >
              {isRefreshingGps ? (
                <ActivityIndicator size="small" color="#16A34A" />
              ) : (
                <RotateCcw size={16} color="#16A34A" />
              )}
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Main Content Area */}
      <ScrollView
        scrollEnabled={!isSosPressing}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: isShortScreen ? 16 : 24 },
        ]}
      >
        {/* Top Banner Notice */}
        <View style={styles.systemBanner}>
          <Sparkles size={13} color="#DC2626" />
          <Text style={[styles.systemBannerText, { fontSize: fontScale(9.5) }]}>
            {t('common.online_status')}
          </Text>
        </View>

        {/* 2. Hero SOS Trigger (Center-Bottom Thumb Zone) */}
        <View style={styles.heroSosSection}>
          <SosPulseButton
            onSosTriggered={handleSosTriggered}
            holdDuration={2000}
            onPressStateChange={setIsSosPressing}
            disabled={cooldownSeconds > 0 || isCheckingSos || isSendingSos}
            cooldownSeconds={cooldownSeconds}
            isActive={isFocused}
          />

          {/* Reference Layout Prompt */}
          <View style={styles.promptContainer}>
            <Text
              style={[
                styles.promptTitle,
                {
                  fontSize: fontScale(isSmallDevice ? 18 : 20),
                  lineHeight: fontScale(isSmallDevice ? 24 : 28),
                },
              ]}
            >
              {t('home.incident_prompt_title', 'Khi có sự cố hoả hoạn hoặc tai nạn')}
            </Text>
            <Text
              style={[
                styles.promptSubtitle,
                {
                  fontSize: fontScale(isSmallDevice ? 12 : 13.5),
                  lineHeight: fontScale(isSmallDevice ? 17 : 20),
                },
              ]}
            >
              {t('home.hold_instruction', 'Nhấn giữ “SOS” để báo cho lực lượng cứu hộ!')}
            </Text>
          </View>
        </View>
      </ScrollView>

      {/* Fullscreen Emergency Dispatch Loading Overlay */}
      {(isSendingSos || isCheckingSos) && (
        <View style={styles.emergencyLoadingOverlay}>
          <View style={styles.emergencyLoadingCard}>
            <ActivityIndicator size="large" color="#DC2626" />
            <Text style={styles.emergencyLoadingTitle}>
              {currentLang === 'en' ? 'ACTIVATING SOS RESCUE' : 'ĐANG KÍCH HOẠT CỨU HỘ SOS'}
            </Text>
            <Text style={styles.emergencyLoadingText}>{sosSendingLoadingText}</Text>
          </View>
        </View>
      )}

      {/* SOS Camera Modal with Auto Audio Recording */}
      <SosCameraModal
        visible={isSosCameraVisible}
        onClose={() => {
          setIsSosCameraVisible(false);
          if (pendingSosAsset || pendingSosAudio) {
            setIsSosConfirmModalVisible(true);
          }
        }}
        onCaptured={handleCameraCaptured}
      />

      {/* SOS Confirm Modal with Note & Cropped Image & Audio */}
      <SosConfirmModal
        visible={isSosConfirmModalVisible}
        onClose={() => {
          setIsSosConfirmModalVisible(false);
          setPendingSosAsset(null);
          setPendingSosAudio(null);
        }}
        photoUri={pendingSosAsset?.uri}
        audioDraft={pendingSosAudio}
        onChangeAudioDraft={setPendingSosAudio}
        address={address}
        initialCoords={coords && coords.latitude !== 0 ? coords : null}
        onConfirm={handleConfirmSosDispatch}
        onRetakePhoto={handleRetakePhotoInConfirm}
        onPickLibrary={handlePickLibraryInConfirm}
      />

      {/* SOS Success Modal Feedback */}
      <SosSuccessModal
        visible={isSosSuccessModalVisible}
        onClose={() => {
          setIsSosSuccessModalVisible(false);
          const incId = activeIncident?.id;
          setActiveIncident(null);
          if (incId) {
            (navigation as any).navigate('SafetyMapTab', { trackingIncidentId: incId, asDuplicateReporter: false });
          }
        }}
        onCancelIncident={handleCancelIncident}
        onTrackOriginal={(origId) => {
          setIsSosSuccessModalVisible(false);
          setActiveIncident(null);
          (navigation as any).navigate('SafetyMapTab', { trackingIncidentId: origId });
        }}
        address={address}
        incident={activeIncident}
      />

      {/* Out of Service Area Informational Modal */}
      <OutOfServiceAreaModal
        visible={outOfAreaInfo.visible}
        onClose={() => setOutOfAreaInfo((prev) => ({ ...prev, visible: false }))}
        areaName={outOfAreaInfo.areaName}
        radiusKm={outOfAreaInfo.radiusKm}
        distanceOutsideKm={outOfAreaInfo.distanceOutsideKm}
        latitude={outOfAreaInfo.latitude}
        longitude={outOfAreaInfo.longitude}
        onPickOnMap={() => navigation.navigate('SafetyMapTab')}
      />
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  header: {
    width: '100%',
    marginBottom: 10,
    marginTop: 2,
  },
  gpsPill: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingVertical: 10,
    paddingHorizontal: 12,
    minHeight: 56,
    gap: 8,
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 5,
    elevation: 2,
  },
  gpsMainAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  locationIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  locationIconBoxCustom: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  locationIconBoxGps: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  addressInfoBlock: {
    flex: 1,
    justifyContent: 'center',
  },
  customBadgeRow: {
    marginBottom: 2,
  },
  customBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#DC2626',
    letterSpacing: 0.3,
  },
  gpsBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#16A34A',
    letterSpacing: 0.3,
  },
  addressText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F172A',
    paddingBottom: 2,
  },
  gpsActionsDivider: {
    width: 1,
    height: 24,
    backgroundColor: '#E2E8F0',
    marginHorizontal: 2,
  },
  gpsResetCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapPickShortcutBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  gpsPulseRing: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(22, 163, 74, 0.25)',
  },
  rotating: {
    transform: [{ rotate: '45deg' }],
  },
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  systemBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(220, 38, 38, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(220, 38, 38, 0.2)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginTop: 4,
    marginBottom: 16,
  },
  systemBannerText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#DC2626',
    letterSpacing: 0.8,
  },
  heroSosSection: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 12,
  },
  emergencyLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
  },
  emergencyLoadingCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
    alignItems: 'center',
    gap: 12,
    width: '85%',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 8,
  },
  emergencyLoadingTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#DC2626',
    letterSpacing: 0.5,
  },
  emergencyLoadingText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
    textAlign: 'center',
    lineHeight: 18,
  },
  promptContainer: {
    alignItems: 'center',
    marginTop: 20,
    paddingHorizontal: 16,
  },
  promptTitle: {
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
  },
  promptSubtitle: {
    fontWeight: '500',
    color: '#475569',
    textAlign: 'center',
    marginTop: 8,
  },
  badgeWrapper: {
    position: 'absolute',
    top: -4,
    right: -4,
    backgroundColor: '#DC2626',
    borderRadius: 9,
    paddingHorizontal: 4,
    paddingVertical: 1,
    minWidth: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
});
