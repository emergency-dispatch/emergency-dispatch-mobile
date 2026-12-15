import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  Easing,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BellRing, X } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { apiService } from '../../api/client';
import { Endpoints } from '../../api/endpoints';
import { incidentService } from '../../services/incident.service';
import { mobileIncidentHub, MobileHubEvents } from '../../services/signalr.service';
import {
  addNotificationResponseListener,
  ensureLocalNotificationsReady,
  presentLocalNotification,
} from '../../services/localNotification.service';
import { storage } from '../../services/storage';
import { useAppStore } from '../../store/useAppStore';
import { formatCitizenAreaAlert, hasActiveTrafficJamNear } from '../../utils/citizenTracking';
import i18n from '../../i18n';
import {
  CitizenRescueAlertModal,
  MobileRescueAlertPayload,
} from './CitizenRescueAlertModal';

interface RawNotificationDto {
  id: string;
  type: string | number;
  title: string;
  message: string;
  incidentId: string | null;
  dataJson: string | null;
  isRead: boolean;
}

interface AreaBannerPayload {
  id: string;
  publicAlertId: string;
  notificationId?: string;
  title: string;
  message: string;
  trafficAdvisory: string | null;
  fullPushBody: string;
}

export const CitizenNotificationListener: React.FC = () => {
  const { user, isAuthenticated } = useAppStore();
  const navigation = useNavigation<any>();
  const insets = useSafeAreaInsets();
  const [activeAlert, setActiveAlert] = useState<MobileRescueAlertPayload | null>(null);
  const [areaBanner, setAreaBanner] = useState<AreaBannerPayload | null>(null);
  const bannerSlideY = useRef(new Animated.Value(-140)).current;
  const bannerOpacity = useRef(new Animated.Value(0)).current;
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledKeysRef = useRef<Set<string>>(new Set());
  const inFlightAreaKeysRef = useRef<Set<string>>(new Set());
  const pollInFlightRef = useRef(false);
  const seededInitialRef = useRef(false);

  const isCitizen = isAuthenticated && user?.role !== 'staff';

  useEffect(() => {
    if (!isCitizen || Platform.OS === 'web') return;

    void ensureLocalNotificationsReady((i18n.language || 'vi').startsWith('vi'));

    return addNotificationResponseListener((data) => {
      if (data.notificationId) {
        apiService.put(Endpoints.NOTIFICATIONS.READ(data.notificationId)).catch(() => {});
      }
      if (data.publicAlertId) {
        navigation.navigate('Main', {
          screen: 'SafetyMapTab',
          params: { focusPublicAlertId: data.publicAlertId },
        });
      } else if (data.trackingIncidentId) {
        navigation.navigate('Main', {
          screen: 'SafetyMapTab',
          params: {
            trackingIncidentId: data.trackingIncidentId,
            fromHistory: true,
            asDuplicateReporter: data.asDuplicateReporter === 'true',
          },
        });
      }
    });
  }, [isCitizen, navigation]);

  useEffect(() => {
    if (areaBanner) {
      try {
        Vibration.vibrate([0, 220, 100, 220]);
      } catch {
        // ignore
      }
      bannerSlideY.setValue(-140);
      bannerOpacity.setValue(0);
      Animated.parallel([
        Animated.spring(bannerSlideY, {
          toValue: 0,
          friction: 9,
          tension: 75,
          useNativeDriver: true,
        }),
        Animated.timing(bannerOpacity, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [areaBanner?.id, bannerOpacity, bannerSlideY]);

  useEffect(() => {
    if (!isCitizen) {
      seededInitialRef.current = false;
      handledKeysRef.current.clear();
      setActiveAlert(null);
      setAreaBanner(null);
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const seenModalsKey = `SEEN_CITIZEN_ALERT_MODALS_${user?.id || 'anon'}`;
    const seenAreasKey = `SEEN_CITIZEN_AREA_ALERTS_${user?.id || 'anon'}`;
    const seenModalsReady = Promise.all([
      storage
        .getItem<string[]>(seenModalsKey)
        .then((saved) => {
          if (!cancelled && Array.isArray(saved)) {
            saved.forEach((k) => handledKeysRef.current.add(k));
          }
        })
        .catch(() => {}),
      storage
        .getItem<string[]>(seenAreasKey)
        .then((saved) => {
          if (!cancelled && Array.isArray(saved)) {
            saved.forEach((id) => handledKeysRef.current.add(`area-${String(id).toLowerCase()}`));
          }
        })
        .catch(() => {}),
    ]);

    const triggerAlert = async (payload: MobileRescueAlertPayload, markNotifId?: string) => {
      await seenModalsReady;
      if (cancelled || handledKeysRef.current.has(payload.id)) return;
      handledKeysRef.current.add(payload.id);
      storage
        .getItem<string[]>(seenModalsKey)
        .then((prev) => {
          const next = Array.isArray(prev) ? prev : [];
          if (!next.includes(payload.id)) {
            return storage.setItem(seenModalsKey, [...next.slice(-49), payload.id]);
          }
        })
        .catch(() => {});
      if (markNotifId) {
        apiService.put(Endpoints.NOTIFICATIONS.READ(markNotifId)).catch(() => {});
      }
      setActiveAlert(payload);
      void presentLocalNotification(
        payload.title,
        payload.message,
        {
          trackingIncidentId: payload.incidentId || undefined,
          asDuplicateReporter: payload.kind === 'duplicate_confirmed' ? 'true' : undefined,
        },
        payload.id
      );
    };

    const verifyOwnActiveIncident = async (incidentId: string | null | undefined): Promise<boolean> => {
      if (!incidentId || !user?.id) return false;
      try {
        const detail = await incidentService.getIncidentById(incidentId);
        if (!detail || detail.viewedAsDuplicateReporter) return false;
        if (detail.status === 'Completed' || detail.status === 'Cancelled') return false;
        if (detail.reportedByUserId && detail.reportedByUserId.toLowerCase() !== user.id.toLowerCase()) {
          return false;
        }
        return true;
      } catch {
        return false;
      }
    };

    const showAreaBanner = async (payload: AreaBannerPayload) => {
      if (handledKeysRef.current.has(payload.id)) return;
      handledKeysRef.current.add(payload.id);

      const seenKey = `SEEN_CITIZEN_AREA_ALERTS_${user?.id || 'anon'}`;
      try {
        const prev = (await storage.getItem<string[]>(seenKey)) || [];
        if (!prev.includes(payload.publicAlertId)) {
          await storage.setItem(seenKey, [...prev.slice(-49), payload.publicAlertId]);
        }
      } catch {
        // ignore storage errors
      }

      if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
      setAreaBanner(payload);
      void presentLocalNotification(
        payload.title,
        payload.fullPushBody,
        {
          publicAlertId: payload.publicAlertId,
          notificationId: payload.notificationId,
        },
        payload.id
      );
      bannerTimerRef.current = setTimeout(() => {
        setAreaBanner(null);
      }, 10000);
    };

    const handleNotification = async (notif: RawNotificationDto, initialSeed = false) => {
      if (!notif?.id) return;
      const key = `notif-${notif.id}`;
      let parsedData: {
        type?: string;
        status?: string;
        assignmentId?: string;
        publicAlertId?: string;
        parentIncidentId?: string;
        plateNumber?: string;
        stationName?: string;
      } = {};
      if (notif.dataJson) {
        try {
          parsedData = JSON.parse(notif.dataJson);
        } catch {
          // ignore
        }
      }

      const isAreaAlert =
        notif.type === 'CitizenIncidentAlert' ||
        notif.type === 6 ||
        parsedData.type === 'citizen_incident_alert';

      if (isAreaAlert) {
        const publicAlertId = parsedData.publicAlertId || notif.id;
        const areaKey = `area-${String(publicAlertId).toLowerCase()}`;
        if (handledKeysRef.current.has(areaKey) || inFlightAreaKeysRef.current.has(areaKey)) return;
        inFlightAreaKeysRef.current.add(areaKey);

        try {
          await seenModalsReady;
          if (cancelled || handledKeysRef.current.has(areaKey)) return;

          if (initialSeed && notif.isRead) {
            handledKeysRef.current.add(areaKey);
            return;
          }

          // Lấy eventType & điểm ùn tắc đang hoạt động để ghi rõ loại sự cố và chỉ kèm cảnh báo ùn tắc khi Operator đã xác nhận
          const [activePin, activeHotspots] = await Promise.all([
            incidentService.getCitizenMapIncidentByAlert(publicAlertId).catch(() => null),
            incidentService.getActiveTrafficHotspots(true).catch(() => []),
          ]);
          if (initialSeed && !activePin) {
            handledKeysRef.current.add(areaKey);
            return;
          }
          if (cancelled) return;

          const hasTrafficJam = Boolean(activePin && hasActiveTrafficJamNear(activePin, activeHotspots));
          const formatted = formatCitizenAreaAlert({
            eventType: activePin?.eventType,
            area: activePin?.area,
            rawMessage: notif.message || activePin?.message,
            lang: (i18n.language || 'vi').startsWith('vi') ? 'vi' : 'en',
            hasTrafficJam,
          });

          await showAreaBanner({
            id: areaKey,
            publicAlertId,
            notificationId: notif.id,
            title: formatted.title,
            message: formatted.headline,
            trafficAdvisory: formatted.trafficAdvisory,
            fullPushBody: formatted.fullPushBody,
          });
        } finally {
          inFlightAreaKeysRef.current.delete(areaKey);
        }
        return;
      }

      if (initialSeed) {
        handledKeysRef.current.add(key);
        return;
      }

      const text = `${notif.title || ''} ${notif.message || ''}`.toLowerCase();
      const isDuplicateConfirmed = text.includes('trùng với sự cố') || text.includes('duplicate');
      const statusNorm = String(parsedData.status || '').toLowerCase();
      const isDispatchedPendingAccept =
        statusNorm === 'dispatched' ||
        text.includes('đang chờ đội xác nhận') ||
        text.includes('đã giao sự cố') ||
        text.includes('waiting for the team to accept');
      const isAccepted =
        !isDispatchedPendingAccept &&
        (statusNorm === 'accepted' ||
          text.includes('đã nhận lệnh') ||
          text.includes('accepted'));

      if (!isDuplicateConfirmed && !isAccepted) return;

      const targetIncidentId = parsedData.parentIncidentId || notif.incidentId || null;
      if (!isDuplicateConfirmed) {
        const isOwn = await verifyOwnActiveIncident(targetIncidentId);
        if (!isOwn) return;
      }

      const alertDedupId = isDuplicateConfirmed
        ? key
        : `accepted-${parsedData.assignmentId || targetIncidentId || notif.id}`;

      const cleanRawMsg = String(notif.message || '').replace(/^\s*\[[^\]]+\]\s*/, '').trim();
      const plateMatch = cleanRawMsg.match(/(?:Vehicle|Xe)\s+(.+?)\s+(?:has accepted|đã nhận lệnh)/i);
      const resolvedPlate = parsedData.plateNumber || plateMatch?.[1]?.trim() || null;
      const isVi = (i18n.language || 'vi').startsWith('vi');

      await triggerAlert(
        {
          id: alertDedupId,
          kind: isDuplicateConfirmed ? 'duplicate_confirmed' : 'accepted',
          title: isDuplicateConfirmed
            ? (isVi ? 'Sự cố đã có người báo cáo' : 'Incident already reported')
            : (isVi ? 'Đội cứu hộ đã nhận lệnh' : 'Rescue team accepted'),
          message: isDuplicateConfirmed
            ? (isVi
                ? 'Đã có người báo cáo sự cố này và trung tâm đang xử lý.'
                : 'This incident has already been reported and dispatch is handling it.')
            : (isVi
                ? (resolvedPlate
                    ? `Xe ${resolvedPlate} đã nhận lệnh và đang chuẩn bị xuất phát tới vị trí của bạn.`
                    : 'Đội cứu hộ đã nhận lệnh và đang chuẩn bị xuất phát tới vị trí của bạn.')
                : (resolvedPlate
                    ? `Vehicle ${resolvedPlate} has accepted and is preparing to head to your location.`
                    : 'Rescue team has accepted and is preparing to head to your location.')),
          incidentId: targetIncidentId,
          plateNumber: parsedData.plateNumber || null,
          stationName: parsedData.stationName || null,
        },
        notif.id
      );
    };

    const pollRecentNotifications = async () => {
      if (pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const res = await apiService.get<{
          success: boolean;
          data?: { items?: RawNotificationDto[] };
        }>(Endpoints.NOTIFICATIONS.BASE, { params: { pageIndex: 1, pageSize: 10 } });
        const items = res?.data?.items || [];
        if (!seededInitialRef.current) {
          seededInitialRef.current = true;
          for (const n of items) {
            await handleNotification(n, true);
          }
          return;
        }
        for (const n of items.filter((x) => !x.isRead)) {
          await handleNotification(n, false);
        }
      } catch {
        // ignore network poll hiccup
      } finally {
        pollInFlightRef.current = false;
      }
    };

    void pollRecentNotifications();
    const pollTimer = setInterval(() => {
      if (AppState.currentState === 'active') {
        void pollRecentNotifications();
      }
    }, 12000);

    mobileIncidentHub.start().catch(() => {});
    const unsubNotif = mobileIncidentHub.on(MobileHubEvents.ReceiveNotification, (notif: RawNotificationDto) => {
      void handleNotification(notif, false);
    });
    const unsubReconn = mobileIncidentHub.onReconnected(() => {
      void pollRecentNotifications();
    });
    const unsubCitizenMap = mobileIncidentHub.on(MobileHubEvents.ReceiveCitizenMapChanged, () => {
      void pollRecentNotifications();
    });
    const appStateSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void pollRecentNotifications();
      }
    });
    const unsubAssign = mobileIncidentHub.on(MobileHubEvents.ReceiveAssignmentStatus, async (evt: any) => {
      if (!evt) return;
      const st = String(evt.status || evt.Status || '');
      if (st !== 'Accepted') return;
      const incId = evt.incidentId || evt.IncidentId;
      const assignId = evt.id || evt.Id || evt.assignmentId || evt.AssignmentId;
      const isOwn = await verifyOwnActiveIncident(incId);
      if (!isOwn) return;
      const isVi = (i18n.language || 'vi').startsWith('vi');
      const plate = evt.plateNumber || evt.PlateNumber || evt.rescueUnitPlate || evt.RescueUnitPlate || null;
      await triggerAlert({
        id: `accepted-${assignId || incId}`,
        kind: 'accepted',
        title: isVi ? 'Đội cứu hộ đã nhận lệnh!' : 'Rescue team accepted!',
        message: isVi
          ? (plate
              ? `Xe ${plate} đã nhận lệnh điều phối và chuẩn bị xuất phát.`
              : 'Đội trực chiến đã nhận lệnh điều phối và chuẩn bị xuất phát.')
          : (plate
              ? `Vehicle ${plate} has accepted and is preparing to head to your location.`
              : 'Rescue team has accepted and is preparing to head to your location.'),
        incidentId: incId || null,
        plateNumber: plate,
        stationName: evt.stationName || evt.StationName || null,
      });
    });

    return () => {
      cancelled = true;
      seededInitialRef.current = false;
      pollInFlightRef.current = false;
      handledKeysRef.current.clear();
      inFlightAreaKeysRef.current.clear();
      setActiveAlert(null);
      setAreaBanner(null);
      clearInterval(pollTimer);
      appStateSub.remove();
      if (bannerTimerRef.current) {
        clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
      unsubNotif();
      unsubReconn();
      unsubCitizenMap();
      unsubAssign();
    };
  }, [isCitizen, user?.id]);

  const dismissAreaBanner = () => {
    const nid = areaBanner?.notificationId;
    setAreaBanner(null);
    if (nid) {
      apiService.put(Endpoints.NOTIFICATIONS.READ(nid)).catch(() => {});
    }
  };

  return (
    <>
      {areaBanner && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.bannerContainer,
            {
              top: Math.max(insets.top + 8, 14),
              opacity: bannerOpacity,
              transform: [{ translateY: bannerSlideY }],
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.92}
            style={styles.bannerCard}
            onPress={() => {
              const pid = areaBanner.publicAlertId;
              dismissAreaBanner();
              navigation.navigate('Main', {
                screen: 'SafetyMapTab',
                params: { focusPublicAlertId: pid },
              });
            }}
          >
            <View style={styles.bannerIconWrap}>
              <BellRing size={18} color="#EA580C" />
            </View>
            <View style={styles.bannerContent}>
              <View style={styles.bannerTopRow}>
                <Text style={styles.bannerTitle} numberOfLines={1}>
                  {areaBanner.title}
                </Text>
                <Text style={styles.bannerTime}>
                  {(i18n.language || 'vi').startsWith('vi') ? 'Vừa xong' : 'Just now'}
                </Text>
              </View>
              <Text style={styles.bannerMessage} numberOfLines={2}>
                {areaBanner.message}
              </Text>
              {areaBanner.trafficAdvisory ? (
                <Text style={styles.bannerTraffic} numberOfLines={2}>
                  ⚠️ {areaBanner.trafficAdvisory}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={dismissAreaBanner}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.bannerClose}
            >
              <X size={16} color="#94A3B8" />
            </TouchableOpacity>
          </TouchableOpacity>
        </Animated.View>
      )}

      <CitizenRescueAlertModal
        alert={activeAlert}
        onTrack={(incidentId) => {
          const isDup = activeAlert?.kind === 'duplicate_confirmed';
          navigation.navigate('Main', {
            screen: 'SafetyMapTab',
            params: {
              trackingIncidentId: incidentId,
              fromHistory: true,
              asDuplicateReporter: isDup,
            },
          });
        }}
        onDismiss={() => setActiveAlert(null)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  bannerContainer: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 9999,
    elevation: 20,
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#FED7AA',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 14,
    elevation: 10,
    gap: 10,
  },
  bannerIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerContent: {
    flex: 1,
  },
  bannerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  bannerTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  bannerTime: {
    fontSize: 11,
    color: '#94A3B8',
  },
  bannerMessage: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#1E293B',
    lineHeight: 17,
  },
  bannerTraffic: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#B45309',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 4,
    marginTop: 5,
    lineHeight: 15.5,
  },
  bannerClose: {
    padding: 4,
  },
});
