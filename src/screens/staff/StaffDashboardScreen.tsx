import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  Alert,
  Linking,
  Platform,
  TouchableOpacity,
  AppState,
  AppStateStatus,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useIsFocused, useFocusEffect } from '@react-navigation/native';
import { scale, verticalScale, moderateScale } from 'react-native-size-matters';
import {
  MapPin,
  Radio,
  PhoneCall,
  PackageCheck,
  ClipboardList,
  Sparkles,
  Flame,
  Navigation,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Clock,
} from 'lucide-react-native';
import { ScreenContainer } from '../../components/layout/ScreenContainer';
import { ConfirmationModal, LanguageSelectorModal } from '../../components/common';
import { useTranslation } from 'react-i18next';
import {
  StaffProfileHeader,
  DutyStatus,
  StationMiniMapCard,
  RecentMissionsList,
  MedicalEquipmentModal,
  MissionDetailModal,
  StaffNotificationsModal,
  StaffReportIncidentModal,
} from '../../components/staff';
import { EmergencyAlertModal } from '../../components/dispatch/EmergencyAlertModal';
import { MissionItem, DispatchNotification } from '../../types/staff';
import {
  EmergencyIncident,
  DispatchAssignmentResponseDto,
  RejectAssignmentPayload,
  MyTeamDto,
  mapAssignmentToIncident,
  FieldIncidentReportResultDto,
} from '../../types/dispatch';
import { staffDispatchService } from '../../services/staffDispatch.service';
import { equipmentService, EquipmentDto } from '../../services/equipment.service';
import { mobileIncidentHub, mobileTrackingHub, MobileHubEvents } from '../../services/signalr.service';
import {
  addNotificationResponseListener,
  ensureLocalNotificationsReady,
  presentLocalNotification,
} from '../../services/localNotification.service';
import { useAppStore } from '../../store/useAppStore';
import { useLocationStore } from '../../store/useLocationStore';
import { resolveIncidentCategory } from '../../utils/incidentFleetMeta';
import { useVehicleCooldown } from '../../hooks/useVehicleCooldown';

export const StaffDashboardScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const isFocused = useIsFocused();
  const { user, updateUser } = useAppStore();
  const {
    coords: gpsCoords,
    address: gpsAddress,
    isFetchingLocation: isLocating,
    refreshLocation,
  } = useLocationStore();

  // Track already handled assignments in this session to prevent duplicate popups
  const handledAssignmentIdsRef = useRef<Set<string>>(new Set());
  const lastAlertedAssignmentIdRef = useRef<string | null>(null);
  const isLoadingStaffRef = useRef(false);
  const lastStaticFetchAtRef = useRef(0);
  const lastUserPatchSigRef = useRef('');

  // State
  const { t, i18n } = useTranslation();
  const [dutyStatus, setDutyStatus] = useState<DutyStatus>('online');
  const [refreshing, setRefreshing] = useState(false);

  // Backend real data
  const [myTeam, setMyTeam] = useState<MyTeamDto | null>(null);
  const [assignments, setAssignments] = useState<DispatchAssignmentResponseDto[]>([]);
  const [notifications, setNotifications] = useState<DispatchNotification[]>([]);
  const [stationEquipment, setStationEquipment] = useState<EquipmentDto[]>([]);

  // Modals state
  const [isEquipmentModalVisible, setIsEquipmentModalVisible] = useState(false);
  const [selectedMission, setSelectedMission] = useState<MissionItem | null>(null);
  const [isNotificationModalVisible, setIsNotificationModalVisible] = useState(false);
  const [isEmergencyAlertVisible, setIsEmergencyAlertVisible] = useState(false);
  const [isSosModalVisible, setIsSosModalVisible] = useState(false);
  const [isNavigateStationModalVisible, setIsNavigateStationModalVisible] = useState(false);
  const [isSettingsModalVisible, setIsSettingsModalVisible] = useState(false);
  const [isLanguageModalVisible, setIsLanguageModalVisible] = useState(false);
  const [isReportIncidentModalVisible, setIsReportIncidentModalVisible] = useState(false);

  // Load Real Data from Backend (gộp request trùng + cache team/thiết bị 60s khi poll nền)
  const loadStaffData = useCallback(async (force = false, includeStatic = false) => {
    if (isLoadingStaffRef.current && !includeStatic) return;
    isLoadingStaffRef.current = true;
    try {
      const shouldLoadStatic = includeStatic || Date.now() - lastStaticFetchAtRef.current > 60_000;
      const [teamRes, assignRes, notifRes, eqRes] = await Promise.all([
        shouldLoadStatic ? staffDispatchService.getMyTeam() : Promise.resolve(null),
        staffDispatchService.getMyAssignments(force),
        staffDispatchService.getNotifications(false, 1, 15),
        shouldLoadStatic ? equipmentService.listEquipment().catch(() => null) : Promise.resolve(null),
      ]);
      if (shouldLoadStatic) {
        lastStaticFetchAtRef.current = Date.now();
      }

      if (teamRes) {
        setMyTeam(teamRes);
        const userPatch = {
          stationId: teamRes.stationId,
          stationName: teamRes.stationName,
          rescueUnitId: teamRes.myTeamRescueUnitId || undefined,
          vehiclePlate: teamRes.myTeamRescueUnitPlate || undefined,
          teamName: teamRes.myTeamName || undefined,
          crewRole: teamRes.myCrewRole || undefined,
          stationOperatorPhone: teamRes.stationOperator?.phoneNumber || undefined,
          stationOperatorName: teamRes.stationOperator?.fullName || undefined,
        };
        const patchSig = JSON.stringify(userPatch);
        if (lastUserPatchSigRef.current !== patchSig) {
          lastUserPatchSigRef.current = patchSig;
          updateUser(userPatch);
        }
      }

      if (assignRes) {
        setAssignments(assignRes);
      }

      if (Array.isArray(eqRes)) {
        setStationEquipment(eqRes);
      }

      if (notifRes && notifRes.length > 0) {
        const mappedNotifs: DispatchNotification[] = notifRes.map((n) => ({
          id: n.id,
          title: n.title,
          message: n.message,
          type: n.type === 'Escalation' ? 'urgent' : n.type === 'JobAssigned' ? 'urgent' : 'info',
          timestamp: new Date(n.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
          isRead: n.isRead,
        }));
        setNotifications(mappedNotifs);
      }
    } catch (err: any) {
      console.warn('Load staff data error:', err?.message);
    } finally {
      isLoadingStaffRef.current = false;
    }
  }, [updateUser]);

  useEffect(() => {
    let mounted = true;

    // 1. Initial fetch with force refresh (including team & equipment)
    loadStaffData(true, true);
    refreshLocation();

    // 2. Connect SignalR hubs
    mobileIncidentHub.start().catch(() => { });
    mobileTrackingHub.start().catch(() => { });

    // 3. Listen for backend real-time dispatch & notification events
    const unsubNotif = mobileIncidentHub.on(MobileHubEvents.ReceiveNotification, () => {
      if (mounted) loadStaffData(true);
    });
    const unsubAssign = mobileIncidentHub.on(MobileHubEvents.ReceiveAssignmentStatus, () => {
      if (mounted) loadStaffData(true);
    });
    const unsubUnitStatus = mobileIncidentHub.on(MobileHubEvents.ReceiveRescueUnitStatus, () => {
      if (mounted) loadStaffData(true);
    });
    const unsubIncUpdate = mobileIncidentHub.on(MobileHubEvents.ReceiveIncidentUpdate, () => {
      if (mounted) loadStaffData(true);
    });
    const unsubIncStatus = mobileIncidentHub.on(MobileHubEvents.ReceiveIncidentStatus, () => {
      if (mounted) loadStaffData(true);
    });
    const unsubReconnect = mobileIncidentHub.onReconnected(() => {
      if (mounted) loadStaffData(true, true);
    });

    // 4. Fallback polling (10s khi app đang foreground — SignalR đã đẩy tức thời khi có lệnh mới)
    const pollInterval = setInterval(() => {
      if (mounted && AppState.currentState === 'active') {
        loadStaffData(true);
      }
    }, 10000);

    // 5. Refresh immediately when returning from background
    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active' && mounted) {
        loadStaffData(true, true);
      }
    });

    return () => {
      mounted = false;
      unsubNotif();
      unsubAssign();
      unsubUnitStatus();
      unsubIncUpdate();
      unsubIncStatus();
      unsubReconnect();
      clearInterval(pollInterval);
      appStateSub.remove();
    };
  }, [loadStaffData]);

  // Refresh handler
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      loadStaffData(true, true),
      refreshLocation(true),
    ]);
    setRefreshing(false);
  }, [loadStaffData, refreshLocation]);

  // Reload immediately when screen comes into focus
  useFocusEffect(
    useCallback(() => {
      loadStaffData(true);
      refreshLocation();
    }, [loadStaffData, refreshLocation])
  );

  // Derived assignments - filter out any already handled in this session
  const dispatchedAssignment = useMemo(() => {
    return assignments.find(
      (a) => a.status === 'Dispatched' && !handledAssignmentIdsRef.current.has(a.id)
    );
  }, [assignments]);

  const activeMissionAssignment = assignments.find(
    (a) => a.status === 'Accepted' || a.status === 'EnRoute' || a.status === 'OnScene'
  );
  const completedAssignments = useMemo(
    () => assignments.filter((a) => a.status === 'Completed'),
    [assignments]
  );

  // Convert completed assignments to RecentMissions
  const missionsList = useMemo<MissionItem[]>(() => {
    return completedAssignments.map((a) => ({
      id: a.id,
      code: a.incidentCode || `#${(a.incidentId || a.id).slice(0, 8).toUpperCase()}`,
      type: 'traffic_accident',
      title: a.incidentTitle || t('staff.emergency_active_title', 'Nhiệm vụ cứu hộ khẩn cấp'),
      severity: a.incidentSeverity === 'Level3' ? 'critical' : 'urgent',
      address: a.incidentAddress || t('staff.incident_scene_fallback', 'Hiện trường'),
      completedAt: a.completedAt
        ? new Date(a.completedAt).toLocaleTimeString(i18n.language?.startsWith('en') ? 'en-US' : 'vi-VN', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        })
        : t('staff.badge_completed', 'Hoàn thành'),
      durationMinutes: 24,
      distanceKm: a.distanceKm ?? 2.1,
      etaMinutes: a.estimatedArrivalMinutes ?? 5,
      status: 'completed',
      patientCount: a.completionReport?.victimsAssistedCount ?? 1,
      destinationHospital: a.completionReport?.handoverEntity || '',
      notes: a.completionReport?.actionsSummary || a.notes || '',
    }));
  }, [completedAssignments, t, i18n.language]);

  const dispatchedIncident = useMemo(() => {
    return dispatchedAssignment ? mapAssignmentToIncident(dispatchedAssignment) : undefined;
  }, [dispatchedAssignment]);

  const activeIncident = useMemo(() => {
    if (dispatchedIncident) return dispatchedIncident;
    if (activeMissionAssignment) return mapAssignmentToIncident(activeMissionAssignment);
    return undefined;
  }, [dispatchedIncident, activeMissionAssignment]);

  // Xin quyền thông báo hệ thống + mở lại màn hình báo động khi Staff bấm thông báo trên thanh nofi
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void ensureLocalNotificationsReady(!i18n.language?.startsWith('en'));

    return addNotificationResponseListener((data) => {
      if (data.staffAssignmentId) {
        navigation.navigate('StaffDashboardTab');
        setIsEmergencyAlertVisible(true);
      }
    });
  }, [i18n.language, navigation]);

  // Tự động bật màn hình báo động + đẩy thông báo lên thanh nofi khi có lệnh điều động mới chưa xử lý
  useEffect(() => {
    if (
      dispatchedAssignment?.id &&
      dispatchedAssignment.id !== lastAlertedAssignmentIdRef.current &&
      !handledAssignmentIdsRef.current.has(dispatchedAssignment.id)
    ) {
      lastAlertedAssignmentIdRef.current = dispatchedAssignment.id;
      setIsEmergencyAlertVisible(true);

      const isEn = i18n.language?.startsWith('en');
      const code = dispatchedAssignment.incidentCode || `#${(dispatchedAssignment.incidentId || dispatchedAssignment.id).slice(0, 8).toUpperCase()}`;
      const sceneTitle = dispatchedAssignment.incidentTitle || (isEn ? 'Emergency rescue mission' : 'Nhiệm vụ cứu hộ khẩn cấp');
      const sceneAddr = dispatchedAssignment.incidentAddress ? ` • ${dispatchedAssignment.incidentAddress}` : '';
      void presentLocalNotification(
        isEn ? '🚨 New Mission Assigned!' : '🚨 Lệnh giao nhiệm vụ mới!',
        `${code} — ${sceneTitle}${sceneAddr}`,
        {
          staffAssignmentId: dispatchedAssignment.id,
          incidentId: dispatchedAssignment.incidentId,
        }
      );
    }
  }, [dispatchedAssignment, i18n.language]);

  const unreadNotificationsCount = notifications.filter((n) => !n.isRead).length;

  // Identity specs
  const responderName = user?.name ? (user.name === 'Lê Quốc Huy' ? 'Trần Cứu Hộ' : user.name) : 'Trần Cứu Hộ';
  const responderRole = user?.crewRole || 'Medic';
  const responderPlate = user?.vehiclePlate || myTeam?.myTeamRescueUnitPlate || '51B-115.02';
  const currentStationName = myTeam?.stationName || user?.stationName || 'FPT Station';
  const teamPlatesDisplay =
    myTeam?.myTeamRescueUnitPlates && myTeam.myTeamRescueUnitPlates.length > 0
      ? myTeam.myTeamRescueUnitPlates.join(', ')
      : responderPlate;

  const cooldown = useVehicleCooldown({
    assignments,
    myTeam,
    rescueUnitId: user?.rescueUnitId,
    vehiclePlate: responderPlate,
  });

  // Duty status toggle handler
  const handleToggleDutyStatus = () => {
    setDutyStatus((prev) => {
      if (prev === 'online') return 'busy';
      if (prev === 'busy') return 'offline';
      return 'online';
    });
  };

  const getStatusBadgeConfig = () => {
    if (cooldown.isCoolingDown) {
      return {
        label:
          cooldown.remainingSeconds > 0
            ? t('staff.status_cooldown_timer', {
                time: cooldown.formattedTimer,
                defaultValue: `⏳ Hồi Sức (${cooldown.formattedTimer})`,
              })
            : t('staff.status_cooldown_almost', '⏳ Hồi Sức (Sắp xong)'),
        sub: 'Vehicle CoolDown',
        bg: '#FFFBEB',
        border: '#FCD34D',
        textColor: '#B45309',
        dotColor: '#D97706',
        operationalText: t('staff.operational_cooldown', 'Phương tiện đang hồi sức & bảo dưỡng sau nhiệm vụ'),
      };
    }

    switch (dutyStatus) {
      case 'online':
        return {
          label: t('staff.status_ready_pill', '🟢 Đang Sẵn Sàng'),
          sub: 'Ready to Dispatch',
          bg: '#ECFDF5',
          border: '#A7F3D0',
          textColor: '#065F46',
          dotColor: '#10B981',
          operationalText: t('staff.operational_ready', 'Sẵn sàng nhận lệnh điều động 24/7'),
        };
      case 'busy':
        return {
          label: t('staff.status_busy_pill', '🟡 Đang Bận'),
          sub: 'On Mission',
          bg: '#FFFBEB',
          border: '#FDE68A',
          textColor: '#92400E',
          dotColor: '#F59E0B',
          operationalText: t('staff.operational_busy', 'Đang thực hiện nhiệm vụ khẩn cấp'),
        };
      case 'offline':
        return {
          label: t('staff.status_offline_pill', '🔴 Nghỉ Ca'),
          sub: 'Off Duty',
          bg: '#FEF2F2',
          border: '#FECACA',
          textColor: '#991B1B',
          dotColor: '#EF4444',
          operationalText: t('staff.operational_offline', 'Đã hoàn tất ca trực & bàn giao xe'),
        };
    }
  };

  const statusConfig = getStatusBadgeConfig();

  // Accept emergency incident -> Call API & Go to IncidentOverviewScreen
  const handleAcceptEmergency = useCallback(
    async (incident: EmergencyIncident) => {
      const targetId = dispatchedAssignment?.id;
      setIsEmergencyAlertVisible(false);

      if (targetId) {
        handledAssignmentIdsRef.current.add(targetId);

        // Optimistically update assignments state so dispatchedAssignment clears immediately
        setAssignments((prev) =>
          prev.map((a) =>
            a.id === targetId ? { ...a, status: 'Accepted' as const } : a
          )
        );

        try {
          await staffDispatchService.updateStatus(targetId, 'Accepted');
        } catch (err: any) {
          console.warn('Accept assignment failed:', err.message);
        }
      }

      navigation.navigate('IncidentOverview', {
        incident,
        assignmentId: targetId,
      });

      loadStaffData(true);
    },
    [navigation, dispatchedAssignment?.id, loadStaffData]
  );

  // Decline emergency incident -> Call API with required reason payload
  const handleDeclineEmergency = useCallback(
    async (payload?: RejectAssignmentPayload) => {
      const targetId = dispatchedAssignment?.id;
      setIsEmergencyAlertVisible(false);

      if (targetId) {
        handledAssignmentIdsRef.current.add(targetId);

        // Optimistically update assignments state
        setAssignments((prev) =>
          prev.map((a) =>
            a.id === targetId ? { ...a, status: 'Rejected' as const } : a
          )
        );

        if (payload) {
          try {
            await staffDispatchService.rejectAssignment(targetId, payload);
            Alert.alert('Đã Từ Chối', 'Lệnh điều động đã được từ chối và chuyển tiếp tới trạm dự bị.');
          } catch (err: any) {
            Alert.alert('Lỗi', err.message || 'Không thể từ chối lệnh điều động.');
          }
        }
      }

      loadStaffData(true);
    },
    [dispatchedAssignment?.id, loadStaffData]
  );

  // Field report success handler (§64)
  const handleFieldReportSuccess = useCallback(
    (result: FieldIncidentReportResultDto) => {
      setIsReportIncidentModalVisible(false);
      const incident = mapAssignmentToIncident(result.assignment);
      navigation.navigate('IncidentOverview', {
        incident,
        assignmentId: result.assignment.id,
      });
      loadStaffData(true);
    },
    [navigation, loadStaffData]
  );

  // Navigate to ongoing active mission
  const handleResumeActiveMission = () => {
    if (activeMissionAssignment) {
      navigation.navigate('IncidentOverview', {
        incident: mapAssignmentToIncident(activeMissionAssignment),
        assignmentId: activeMissionAssignment.id,
      });
    }
  };

  // SOS Emergency Hotline Call
  const handleConfirmSosCall = () => {
    setIsSosModalVisible(false);
    const operatorPhone = myTeam?.stationOperator?.phoneNumber || user?.stationOperatorPhone || '115';
    const operatorName = myTeam?.stationOperator?.fullName || user?.stationOperatorName || 'Tổng Đài Điều Hành Khẩn Cấp';
    Linking.openURL(`tel:${operatorPhone}`).catch(() => {
      Alert.alert('Thông Báo', `Đang kết nối qua kênh đàm thoại điều phối: ${operatorName} (${operatorPhone})`);
    });
  };

  // Navigate to Station
  const handleConfirmNavigateStation = () => {
    setIsNavigateStationModalVisible(false);
    const stationQuery = encodeURIComponent(currentStationName);
    const url = Platform.select({
      ios: `maps:0,0?q=${stationQuery}`,
      android: `geo:0,0?q=${stationQuery}`,
    });
    if (url) Linking.openURL(url).catch(() => { });
  };

  // Settings action
  const handleOpenSettings = () => {
    setIsSettingsModalVisible(true);
  };

  // Full Mission History
  const handleViewAllHistory = () => {
    (navigation as any).navigate('StaffHistoryTab');
  };

  // Mark all notifications read
  const handleMarkAllRead = async () => {
    await staffDispatchService.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  return (
    <ScreenContainer
      backgroundColor="#F8FAFC"
      edges={['top', 'left', 'right']}
      safeArea
      statusBarStyle="dark-content"
    >
      <View style={styles.mainWrapper}>
        {/* Scrollable Dashboard Content */}
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: verticalScale(90) },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor="#DC2626"
              colors={['#DC2626', '#EF4444']}
            />
          }
        >
          {/* 1. Header / Profile Section: Compact Row */}
          <StaffProfileHeader
            name={responderName}
            role={responderRole}
            vehiclePlate={responderPlate}
            dutyStatus={dutyStatus}
            unreadNotificationsCount={unreadNotificationsCount}
            onPressNotifications={() => setIsNotificationModalVisible(true)}
            onPressSettings={handleOpenSettings}
            onPressLanguage={() => setIsLanguageModalVisible(true)}
            currentLang={i18n.language}
            onPressAvatar={() =>
              Alert.alert(
                'Kíp Trực Cấp Cứu',
                `${responderName}\nVai trò: ${responderRole}\nTrạm: ${currentStationName}\nXe trực: ${responderPlate}`
              )
            }
          />

          {/* 2. Shift & Operational Status (Hero Card) */}
          {dispatchedAssignment ? (() => {
            const dispatchCatMeta = resolveIncidentCategory(undefined, dispatchedAssignment.incidentTitle);
            const DispatchCatIcon = dispatchCatMeta.icon;
            return (
              /* High-Priority Active Dispatch Banner */
              <TouchableOpacity
                activeOpacity={0.88}
                style={[styles.heroCard, styles.emergencyAlertBannerActive]}
                onPress={() => setIsEmergencyAlertVisible(true)}
              >
                <View style={styles.heroAlertHeader}>
                  <View style={styles.emergencyTag}>
                    <DispatchCatIcon size={moderateScale(13)} color="#FFFFFF" />
                    <Text style={styles.emergencyTagText}>{t('staff.active_incident_banner', 'LỆNH ĐIỀU ĐỘNG KHẨN CẤP')}</Text>
                  </View>
                  <View style={styles.liveTimerPill}>
                    <Text style={styles.liveTimerText}>{t('staff.tap_accept_banner', 'CHẠM TIẾP NHẬN ⚡')}</Text>
                  </View>
                </View>

                <Text style={styles.emergencyBannerTitle}>
                  {dispatchedAssignment.incidentTitle || t('staff.dispatched_emergency_title', 'SỰ CỐ KHẨN CẤP CẦN XUẤT KÍCH')}
                </Text>
                <Text style={styles.emergencyBannerSub} numberOfLines={2}>
                  📍 {dispatchedAssignment.incidentAddress || t('staff.incident_scene_fallback', 'Hiện trường sự cố')}
                </Text>
              </TouchableOpacity>
            );
          })() : activeMissionAssignment ? (() => {
            const activeMissionCatMeta = resolveIncidentCategory(undefined, activeMissionAssignment.incidentTitle);
            const ActiveMissionCatIcon = activeMissionCatMeta.icon;
            return (
              /* Ongoing Active Mission Banner */
              <TouchableOpacity
                activeOpacity={0.88}
                style={[
                  styles.heroCard,
                  { backgroundColor: '#F0FDF4', borderColor: '#10B981' },
                ]}
                onPress={handleResumeActiveMission}
              >
                <View style={styles.heroAlertHeader}>
                  <View style={[styles.emergencyTag, { backgroundColor: '#059669' }]}>
                    <ActiveMissionCatIcon size={moderateScale(13)} color="#FFFFFF" />
                    <Text style={styles.emergencyTagText}>
                      {t('staff.status_in_progress', 'ĐANG XỬ LÝ')} ({activeMissionAssignment.status.toUpperCase()})
                    </Text>
                  </View>
                  <View style={[styles.liveTimerPill, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
                    <Text style={[styles.liveTimerText, { color: '#059669' }]}>{t('staff.resume_shift_btn', 'TIẾP TỤC CA TRỰC →')}</Text>
                  </View>
                </View>

                <Text style={[styles.emergencyBannerTitle, { color: '#065F46' }]}>
                  {activeMissionAssignment.incidentTitle || t('staff.emergency_active_title', 'Nhiệm Vụ Cứu Hộ Đang Diễn Ra')}
                </Text>
                <Text style={styles.emergencyBannerSub} numberOfLines={2}>
                  📍 {activeMissionAssignment.incidentAddress || t('staff.emergency_active_sub', 'Hiện trường sự cố')}
                </Text>
              </TouchableOpacity>
            );
          })() : (
            /* Hero Card: Current Station + Prominent Status Toggle */
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                {/* Current Station Info */}
                <View style={styles.stationInfoGroup}>
                  <View style={styles.stationPinWrap}>
                    <MapPin size={moderateScale(18)} color="#DC2626" />
                  </View>
                  <View style={styles.stationTextCol}>
                    <Text style={styles.stationSubLabel}>{t('staff.current_duty_station', 'Trạm trực hiện tại')}</Text>
                    <Text style={styles.stationNameText} numberOfLines={1}>
                      {currentStationName}
                    </Text>
                  </View>
                </View>

                {/* Status Toggle / Indicator: Prominent Pill Badge */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={cooldown.isCoolingDown}
                  style={[
                    styles.statusPillBadge,
                    { backgroundColor: statusConfig.bg, borderColor: statusConfig.border },
                  ]}
                  onPress={handleToggleDutyStatus}
                >
                  <Text
                    style={[styles.statusPillText, { color: statusConfig.textColor }]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.15}
                  >
                    {statusConfig.label}
                  </Text>
                </TouchableOpacity>
              </View>

              {/* BR-27: Thời gian hồi sức xe (CoolDown) sau khi nộp biên bản nghiệm thu */}
              {cooldown.isCoolingDown ? (
                <View style={styles.cooldownBanner}>
                  <View style={styles.cooldownHeaderRow}>
                    <View style={styles.cooldownTitleWrap}>
                      <Clock size={moderateScale(15)} color="#D97706" />
                      <Text
                        style={styles.cooldownTitleText}
                        numberOfLines={2}
                        maxFontSizeMultiplier={1.15}
                      >
                        {t('staff.cooldown_banner_title', 'Phương Tiện Đang Trong Thời Gian Hồi Sức')}
                      </Text>
                    </View>
                    <View style={styles.cooldownTimerPill}>
                      <Text style={styles.cooldownTimerText} maxFontSizeMultiplier={1.15}>
                        {cooldown.remainingSeconds > 0
                          ? cooldown.formattedTimer
                          : t('staff.cooldown_almost_done', 'Sắp xong')}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.cooldownDescText} maxFontSizeMultiplier={1.15}>
                    {t('staff.cooldown_banner_desc', {
                      plates: teamPlatesDisplay,
                      minutes: Math.max(1, Math.round(cooldown.totalSeconds / 60)),
                      defaultValue: `Sau khi hoàn tất nghiệm thu ca sự cố, phương tiện (${teamPlatesDisplay}) bước vào ${Math.max(1, Math.round(cooldown.totalSeconds / 60))} phút hồi sức để bảo dưỡng trang bị, nạp dưỡng khí và kiểm tra sẵn sàng trước khi CAD phát lệnh mới.`,
                    })}
                  </Text>

                  <View style={styles.cooldownProgressTrack}>
                    <View
                      style={[
                        styles.cooldownProgressFill,
                        { width: `${Math.round(cooldown.progress * 100)}%` },
                      ]}
                    />
                  </View>
                </View>
              ) : (
                /* Actionable High-Contrast Operational Status Row */
                <View style={styles.operationalStatusRow}>
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={styles.operationalBadge}
                    onPress={() => setIsEmergencyAlertVisible(true)}
                  >
                    <Radio size={moderateScale(13)} color={statusConfig.dotColor} />
                    <Text style={[styles.operationalText, { color: statusConfig.textColor }]}>
                      {statusConfig.operationalText}
                    </Text>
                  </TouchableOpacity>

                  {/* Subtle Debug / Simulation Trigger */}
                  <TouchableOpacity
                    activeOpacity={0.7}
                    style={styles.subtleDebugBtn}
                    onPress={() => setIsEmergencyAlertVisible(true)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessible={true}
                    accessibilityLabel="Mô phỏng thử nghiệm điều phối"
                  >
                    <Sparkles size={moderateScale(14)} color="#DC2626" />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          )}

          {/* 3. Field Incident Report Action (§64) */}
          <TouchableOpacity
            activeOpacity={0.85}
            style={styles.fieldReportBanner}
            onPress={() => setIsReportIncidentModalVisible(true)}
          >
            <View style={styles.fieldReportIconWrap}>
              <ShieldAlert size={moderateScale(20)} color="#DC2626" />
            </View>
            <View style={styles.fieldReportTextWrap}>
              <View style={styles.fieldReportTitleRow}>
                <Text style={styles.fieldReportTitle}>Báo Sự Cố Hiện Trường</Text>
                <View style={styles.fieldReportBadge}>
                  <Text style={styles.fieldReportBadgeText}>Tự Nhận Lệnh</Text>
                </View>
              </View>
              <Text style={styles.fieldReportSubtitle}>
                Tổ phát hiện sự cố trực tiếp, lập hồ sơ & tác chiến ngay
              </Text>
            </View>
          </TouchableOpacity>

          {/* 4. Quick Actions: 2-Column Clean Utility Grid */}
          <View style={styles.quickUtilityGrid}>
            {/* Kiểm tra trang bị */}
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.utilityCard}
              onPress={() => setIsEquipmentModalVisible(true)}
            >
              <View style={[styles.utilityIconWrap, { backgroundColor: '#EFF6FF' }]}>
                <PackageCheck size={moderateScale(20)} color="#2563EB" />
              </View>
              <View style={styles.utilityTextWrap}>
                <Text style={styles.utilityTitle} numberOfLines={1}>
                  {t('staff.check_gear') || 'Kiểm tra trang bị'}
                </Text>
                <Text style={styles.utilitySub} numberOfLines={1}>
                  {stationEquipment.length > 0
                    ? `${stationEquipment.filter((e) => e.status === 'Available').length}/${stationEquipment.length} sẵn sàng`
                    : t('staff.gear_subtitle_dynamic', 'Vật tư & Thiết bị trạm')}
                </Text>
              </View>
            </TouchableOpacity>

            {/* Nhật ký sự cố */}
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.utilityCard}
              onPress={handleViewAllHistory}
            >
              <View style={[styles.utilityIconWrap, { backgroundColor: '#FEF2F2' }]}>
                <ClipboardList size={moderateScale(20)} color="#DC2626" />
              </View>
              <View style={styles.utilityTextWrap}>
                <Text style={styles.utilityTitle} numberOfLines={1}>
                  {t('staff.shift_history') || 'Nhật ký sự cố'}
                </Text>
                <Text style={styles.utilitySub} numberOfLines={1}>
                  {completedAssignments.length > 0
                    ? t('staff.completed_cases', { count: completedAssignments.length, defaultValue: `${completedAssignments.length} ca hoàn tất` })
                    : t('staff.mission_history_empty', 'Lịch sử tiếp nhận')}
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* 5. Station & Tactical Mini-Map Card */}
          <StationMiniMapCard
            stationName={`${currentStationName} - ${t('staff.rescue_and_ems', 'Cứu Hộ & Cấp Cứu')}`}
            stationAddress={
              gpsAddress && gpsAddress !== 'Đang xác định vị trí...'
                ? gpsAddress
                : myTeam?.stationAddress || t('staff.default_station_address', 'Lô E2a-7, Đường D1, Khu Công Nghệ Cao, TP. Thủ Đức')
            }
            vehicleModel={`${t('staff.vehicle_ambulance_icu', 'Xe Cứu Thương ICU')} #${responderPlate}`}
            vehicleStatus={
              cooldown.isCoolingDown
                ? cooldown.remainingSeconds > 0
                  ? t('staff.vehicle_status_cooldown', {
                      time: cooldown.formattedTimer,
                      defaultValue: `Đang hồi sức tại trạm • Còn ${cooldown.formattedTimer}`,
                    })
                  : t('staff.vehicle_status_cooldown_almost', 'Đang hồi sức tại trạm • Sắp sẵn sàng')
                : cooldown.normalizedVehicleStatus === 'Maintenance'
                  ? t('staff.vehicle_status_maintenance', 'Đang bảo trì kỹ thuật • Tạm ngưng điều phối')
                  : dutyStatus === 'online'
                    ? t('staff.vehicle_status_ready', 'Đang trực tại trạm • Sẵn sàng xuất kích')
                    : dutyStatus === 'busy'
                      ? t('staff.vehicle_status_busy', 'Kiểm tra thiết bị & nạp khí SCBA')
                      : t('staff.vehicle_status_off', 'Đã nghỉ ca • Bàn giao xe')
            }
            latitude={gpsCoords.latitude}
            longitude={gpsCoords.longitude}
            isLocating={isLocating}
            onPressNavigateStation={() => setIsNavigateStationModalVisible(true)}
            onPressOpenFullMap={() => navigation.navigate('TacticalMapTab')}
          />

          {/* 6. Recent Missions List */}
          <RecentMissionsList
            missions={missionsList}
            onPressMission={(mission) => setSelectedMission(mission)}
            onPressViewAll={handleViewAllHistory}
          />
        </ScrollView>

        {/* 7. Fixed Emergency Action Bar: Full-Width High-Contrast SOS/Dispatch Button */}
        <View style={[styles.fixedEmergencyBar, { paddingBottom: Math.max(insets.bottom, verticalScale(10)) }]}>
          <TouchableOpacity
            activeOpacity={0.88}
            style={styles.emergencySosButton}
            onPress={() => setIsSosModalVisible(true)}
          >
            <PhoneCall size={moderateScale(18)} color="#FFFFFF" strokeWidth={2.4} />
            <Text style={styles.emergencySosButtonText}>
              {t('staff.call_dispatch', 'GỌI ĐIỀU HÀNH KHẨN CẤP (24/7)')}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Interactive Modals */}
        {dispatchedIncident && (
          <EmergencyAlertModal
            visible={isEmergencyAlertVisible && isFocused}
            incident={dispatchedIncident}
            assignmentId={dispatchedAssignment?.id}
            onAccept={handleAcceptEmergency}
            onDecline={handleDeclineEmergency}
          />
        )}

        <ConfirmationModal
          visible={isSosModalVisible}
          type="danger"
          title={t('staff.call_dispatch_modal_title', 'Gọi Điều Hành Khẩn Cấp')}
          description={t(
            'staff.call_dispatch_modal_desc',
            'Kết nối trực tiếp tới Trung tâm Chỉ huy Điều phối Cấp cứu 115 / CAD để báo cáo hoặc yêu cầu chi viện khẩn.'
          )}
          highlightBadge={t('staff.hotline_badge', 'HOTLINE ĐIỀU PHỐI 24/7')}
          confirmText={t('staff.call_now', 'Gọi Ngay')}
          cancelText={t('common.cancel', 'Hủy Bỏ')}
          onConfirm={handleConfirmSosCall}
          onCancel={() => setIsSosModalVisible(false)}
        />

        <ConfirmationModal
          visible={isNavigateStationModalVisible}
          type="info"
          title={t('staff.navigate_station_modal_title', 'Dẫn Đường Về Trạm')}
          description={t('staff.navigate_station_modal_desc', {
            station: currentStationName,
            defaultValue: `Khởi chạy lộ trình ưu tiên dẫn đường xe cấp cứu về ${currentStationName}.`,
          })}
          highlightBadge={`${t('staff.vehicle_prefix', 'XE')} ${responderPlate}`}
          confirmText={t('staff.start_nav', 'Bắt Đầu Đi')}
          cancelText={t('common.close', 'Đóng')}
          onConfirm={handleConfirmNavigateStation}
          onCancel={() => setIsNavigateStationModalVisible(false)}
        />

        <ConfirmationModal
          visible={isSettingsModalVisible}
          type="primary"
          title={t('staff.shift_config_modal_title', 'Cấu Hình Ca Trực & Xe')}
          description={t('staff.shift_config_modal_desc', 'Thông tin phân công nhiệm vụ kíp trực hiện tại:')}
          highlightBadge={t('staff.icu_crew_badge', 'KÍP TRỰC CẤP CỨU ICU')}
          highlightText={`• ${t('staff.officer_on_duty', 'Cán bộ trực')}: ${responderName}\n• ${t('staff.role_label', 'Vai trò')}: ${responderRole}\n• ${t('staff.ambulance_label', 'Xe cấp cứu')}: ${responderPlate}\n• ${t('staff.station_label', 'Trạm')}: ${currentStationName}`}
          singleButton
          confirmText={t('common.understood', 'Đã Rõ')}
          onConfirm={() => setIsSettingsModalVisible(false)}
          onCancel={() => setIsSettingsModalVisible(false)}
        />

        <MedicalEquipmentModal
          visible={isEquipmentModalVisible}
          onClose={() => setIsEquipmentModalVisible(false)}
          stationId={myTeam?.stationId || user?.stationId || undefined}
          stationName={currentStationName}
          rescueUnitId={user?.rescueUnitId || myTeam?.myTeamRescueUnitId || undefined}
          vehiclePlate={responderPlate}
          teamPlates={myTeam?.myTeamRescueUnitPlates}
          initialItems={stationEquipment}
          onEquipmentUpdated={(updatedList) => {
            if (updatedList) setStationEquipment(updatedList);
            loadStaffData(true);
          }}
        />

        <MissionDetailModal
          visible={!!selectedMission}
          mission={selectedMission}
          onClose={() => setSelectedMission(null)}
        />

        <StaffNotificationsModal
          visible={isNotificationModalVisible}
          notifications={notifications}
          onClose={() => setIsNotificationModalVisible(false)}
          onMarkAllRead={handleMarkAllRead}
        />

        <LanguageSelectorModal
          visible={isLanguageModalVisible}
          onClose={() => setIsLanguageModalVisible(false)}
        />

        {/* Báo sự cố hiện trường (§64: POST /api/dispatch/field-report) */}
        <StaffReportIncidentModal
          visible={isReportIncidentModalVisible}
          onClose={() => setIsReportIncidentModalVisible(false)}
          onSubmitSuccess={handleFieldReportSuccess}
          defaultVehicleId={user?.rescueUnitId}
          defaultPlate={responderPlate}
          teamName={myTeam?.myTeamName || user?.teamName}
        />
      </View>
    </ScreenContainer>
  );
};

const styles = StyleSheet.create({
  mainWrapper: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: scale(16),
    paddingTop: verticalScale(8),
  },

  /* Hero Card: Shift & Operational Status */
  fieldReportBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF1F2',
    borderWidth: 1.5,
    borderColor: '#FECDD3',
    borderRadius: moderateScale(14),
    padding: moderateScale(12),
    marginBottom: verticalScale(12),
    gap: scale(10),
  },
  fieldReportIconWrap: {
    width: moderateScale(40),
    height: moderateScale(40),
    borderRadius: moderateScale(12),
    backgroundColor: '#FFE4E6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fieldReportTextWrap: {
    flex: 1,
  },
  fieldReportTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
  },
  fieldReportTitle: {
    fontSize: moderateScale(13),
    fontWeight: '800',
    color: '#9F1239',
  },
  fieldReportBadge: {
    paddingHorizontal: scale(6),
    paddingVertical: verticalScale(2),
    borderRadius: moderateScale(6),
    backgroundColor: '#DC2626',
  },
  fieldReportBadgeText: {
    fontSize: moderateScale(9),
    fontWeight: '800',
    color: '#FFFFFF',
  },
  fieldReportSubtitle: {
    fontSize: moderateScale(11),
    color: '#BE123C',
    marginTop: verticalScale(2),
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(14),
    padding: moderateScale(14),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: verticalScale(12),
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stationInfoGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingRight: scale(8),
  },
  stationPinWrap: {
    width: moderateScale(34),
    height: moderateScale(34),
    borderRadius: moderateScale(17),
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: scale(10),
  },
  stationTextCol: {
    flex: 1,
  },
  stationSubLabel: {
    fontSize: moderateScale(10),
    fontWeight: '600',
    color: '#64748B',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  stationNameText: {
    fontSize: moderateScale(15),
    fontWeight: '800',
    color: '#0F172A',
    marginTop: verticalScale(1),
  },
  statusPillBadge: {
    paddingVertical: verticalScale(5),
    paddingHorizontal: scale(10),
    borderRadius: moderateScale(16),
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPillText: {
    fontSize: moderateScale(11.5),
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  operationalStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: verticalScale(10),
    paddingTop: verticalScale(10),
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  operationalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    flex: 1,
  },
  operationalText: {
    fontSize: moderateScale(11.5),
    fontWeight: '600',
  },
  cooldownBanner: {
    marginTop: verticalScale(12),
    padding: moderateScale(12),
    borderRadius: moderateScale(12),
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    gap: verticalScale(8),
  },
  cooldownHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: scale(8),
  },
  cooldownTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    flex: 1,
    minWidth: 0,
  },
  cooldownTitleText: {
    fontSize: moderateScale(12),
    fontWeight: '800',
    color: '#92400E',
    flexShrink: 1,
  },
  cooldownTimerPill: {
    backgroundColor: '#FDE68A',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: moderateScale(8),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(3),
    flexShrink: 0,
  },
  cooldownTimerText: {
    fontSize: moderateScale(12),
    fontWeight: '900',
    color: '#78350F',
    fontVariant: ['tabular-nums'],
  },
  cooldownDescText: {
    fontSize: moderateScale(11),
    lineHeight: moderateScale(16),
    color: '#92400E',
  },
  cooldownProgressTrack: {
    width: '100%',
    height: verticalScale(6),
    backgroundColor: '#FDE68A',
    borderRadius: moderateScale(99),
    overflow: 'hidden',
  },
  cooldownProgressFill: {
    height: '100%',
    backgroundColor: '#D97706',
    borderRadius: moderateScale(99),
  },
  subtleDebugBtn: {
    padding: moderateScale(4),
    borderRadius: moderateScale(6),
  },

  /* Active Emergency Alert Banner in Hero Card */
  emergencyAlertBannerActive: {
    borderColor: '#DC2626',
    borderWidth: 1.5,
    backgroundColor: '#FEF2F2',
  },
  heroAlertHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: verticalScale(6),
    gap: scale(6),
  },
  emergencyTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DC2626',
    paddingVertical: verticalScale(3),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(6),
    gap: scale(4),
  },
  emergencyTagText: {
    fontSize: moderateScale(10),
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.5,
  },
  liveTimerPill: {
    backgroundColor: '#FFFBEB',
    paddingVertical: verticalScale(2.5),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(10),
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  liveTimerText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#B45309',
  },
  emergencyBannerTitle: {
    fontSize: moderateScale(14),
    fontWeight: '900',
    color: '#991B1B',
    letterSpacing: 0.3,
  },
  emergencyBannerSub: {
    fontSize: moderateScale(11.5),
    color: '#475569',
    fontWeight: '600',
    marginTop: verticalScale(3),
  },

  /* Quick Actions: 2-Column Clean Utility Grid */
  quickUtilityGrid: {
    flexDirection: 'row',
    gap: scale(10),
    marginBottom: verticalScale(12),
  },
  utilityCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(12),
    padding: moderateScale(12),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
  },
  utilityIconWrap: {
    width: moderateScale(36),
    height: moderateScale(36),
    borderRadius: moderateScale(10),
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: scale(10),
  },
  utilityTextWrap: {
    flex: 1,
  },
  utilityTitle: {
    fontSize: moderateScale(12),
    fontWeight: '700',
    color: '#0F172A',
  },
  utilitySub: {
    fontSize: moderateScale(10),
    color: '#64748B',
    marginTop: verticalScale(1.5),
  },

  /* Fixed Emergency Action Bar */
  fixedEmergencyBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: scale(16),
    paddingTop: verticalScale(10),
    elevation: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
  },
  emergencySosButton: {
    backgroundColor: '#DC2626',
    borderRadius: moderateScale(12),
    paddingVertical: verticalScale(13),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(8),
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 3,
  },
  emergencySosButtonText: {
    color: '#FFFFFF',
    fontSize: moderateScale(13),
    fontWeight: '800',
    letterSpacing: 0.6,
  },
});
