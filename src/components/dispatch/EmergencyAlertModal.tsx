import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Animated,
  Easing,
  ScrollView,
  Alert,
  StatusBar,
  Platform,
  Vibration,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  Clock,
  MapPin,
  Navigation,
  Truck,
  Users,
  ShieldAlert,
  CheckCircle2,
  X,
  Radio,
  Zap,
  Maximize2,
  Minimize2,
  Plus,
  Minus,
  Crosshair,
  AlertTriangle,
  Route as RouteIcon,
} from 'lucide-react-native';
import { scale, verticalScale, moderateScale } from 'react-native-size-matters';
import { ConfirmationModal } from '../common/ConfirmationModal';
import {
  EmergencyIncident,
  RejectAssignmentPayload,
} from '../../types/dispatch';
import { StaffRejectModal } from '../staff/StaffRejectModal';
import { MapboxView, MapboxViewRef } from '../map/MapboxView';
import { mapboxService, MapMarkerItem, RoutePoint } from '../../services/mapbox.service';
import { resolveIncidentCategory, resolveVehicleMeta } from '../../utils/incidentFleetMeta';

interface EmergencyAlertModalProps {
  visible: boolean;
  incident?: EmergencyIncident;
  assignmentId?: string;
  onAccept: (incident: EmergencyIncident) => Promise<void> | void;
  onDecline: (payload?: RejectAssignmentPayload) => Promise<void> | void;
  onTimeout?: () => void;
}

export const EmergencyAlertModal: React.FC<EmergencyAlertModalProps> = ({
  visible,
  incident,
  assignmentId,
  onAccept,
  onDecline,
  onTimeout,
}) => {
  if (!visible || !incident) {
    return null;
  }

  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [isRejectModalVisible, setIsRejectModalVisible] = useState<boolean>(false);
  const [routeCoordinates, setRouteCoordinates] = useState<RoutePoint[]>([]);
  const [routeDistanceKm, setRouteDistanceKm] = useState<number | undefined>(undefined);
  const [routeEtaMinutes, setRouteEtaMinutes] = useState<number | undefined>(undefined);
  const [reroutedAroundTrafficJam, setReroutedAroundTrafficJam] = useState<boolean>(false);
  const [trafficJamsOnRoute, setTrafficJamsOnRoute] = useState<number>(0);

  // Map refs & zoom / expand states
  const mapRef = useRef<MapboxViewRef>(null);
  const fullscreenMapRef = useRef<MapboxViewRef>(null);
  const [isMapExpanded, setIsMapExpanded] = useState<boolean>(false);
  const [isFullscreenMapModal, setIsFullscreenMapModal] = useState<boolean>(false);
  const [isInteractingWithMap, setIsInteractingWithMap] = useState<boolean>(false);

  const handleZoomIn = () => {
    mapRef.current?.zoomIn();
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut();
  };

  const handleFitBounds = () => {
    mapRef.current?.fitBounds();
  };

  const handleToggleExpandMap = () => {
    setIsMapExpanded((prev) => !prev);
  };

  // Safe area insets calculation across Android/iOS devices
  const statusBarHeight = Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : insets.top;
  const topSafePadding = Math.max(insets.top, statusBarHeight, 24);
  const bottomSafePadding = Math.max(insets.bottom, 16);

  // Animation values
  const pulseBorderAnim = useRef(new Animated.Value(0.4)).current;
  const beaconGlowAnim = useRef(new Animated.Value(1)).current;

  // Resolve category and fleet vehicle meta matching Web FE
  const categoryMeta = useMemo(
    () => resolveIncidentCategory(undefined, incident.category || incident.title),
    [incident.category, incident.title]
  );
  const CategoryIcon = categoryMeta.icon;

  const vehicleMeta = useMemo(
    () => resolveVehicleMeta(undefined, incident.assignedUnit),
    [incident.assignedUnit]
  );
  const VehicleIcon = vehicleMeta.icon;

  // Compute markers for Mapbox (Ambulance + Incident location)
  const mapMarkers = useMemo<MapMarkerItem[]>(() => {
    return [
      {
        id: 'origin-ambulance',
        title: incident.assignedUnit || vehicleMeta.label,
        description: incident.originCoords?.label || 'Vị trí xe hiện tại',
        latitude: incident.originCoords.latitude,
        longitude: incident.originCoords.longitude,
        type: 'rescue_unit',
        unitType: vehicleMeta.code,
        status: 'enroute',
      },
      {
        id: 'target-incident',
        title: incident.title || 'Hiện Trường Khẩn Cấp',
        description: incident.address || 'Vị trí tai nạn',
        latitude: incident.targetCoords.latitude,
        longitude: incident.targetCoords.longitude,
        type: 'incident',
        category: categoryMeta.category,
        severity: 'Critical',
      },
    ];
  }, [incident, vehicleMeta, categoryMeta]);

  // Fetch actual driving route from Backend (avoiding confirmed traffic jams) with OSRM/Mapbox fallback
  useEffect(() => {
    if (visible && incident?.originCoords && incident?.targetCoords) {
      let isMounted = true;
      mapboxService
        .getAssignmentRouteWithDetails(
          assignmentId || incident.assignmentId,
          incident.originCoords,
          incident.targetCoords
        )
        .then((res) => {
          if (isMounted) {
            setRouteCoordinates(res.points);
            setRouteDistanceKm(res.distanceKm);
            setRouteEtaMinutes(res.durationMinutes);
            setReroutedAroundTrafficJam(Boolean(res.reroutedAroundTrafficJam));
            setTrafficJamsOnRoute(res.trafficJamsOnRoute ?? 0);
          }
        })
        .catch(() => {
          if (isMounted) {
            setRouteCoordinates([incident.originCoords, incident.targetCoords]);
          }
        });

      return () => {
        isMounted = false;
      };
    }
  }, [visible, assignmentId, incident]);

  // Animation loops & vibration alert
  useEffect(() => {
    if (visible) {
      try {
        Vibration.vibrate([0, 500, 200, 500]);
      } catch {
        // ignore
      }

      // Pulsing border effect (Emergency beacon)
      const pulseLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseBorderAnim, {
            toValue: 1,
            duration: 650,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseBorderAnim, {
            toValue: 0.35,
            duration: 650,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ])
      );
      pulseLoop.start();

      // Flashing alert beacon
      const beaconLoop = Animated.loop(
        Animated.sequence([
          Animated.timing(beaconGlowAnim, {
            toValue: 1.35,
            duration: 400,
            useNativeDriver: true,
          }),
          Animated.timing(beaconGlowAnim, {
            toValue: 0.9,
            duration: 400,
            useNativeDriver: true,
          }),
        ])
      );
      beaconLoop.start();

      return () => {
        pulseLoop.stop();
        beaconLoop.stop();
      };
    }
  }, [visible, pulseBorderAnim, beaconGlowAnim]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      statusBarTranslucent
    >
      <StatusBar barStyle="dark-content" />
      <View
        style={[
          styles.modalRoot,
          {
            paddingTop: topSafePadding + verticalScale(4),
            paddingBottom: bottomSafePadding,
          },
        ]}
      >
        {/* Pulsing Emergency Ambient Glow Border */}
        <Animated.View
          style={[
            styles.pulsingGlowFrame,
            {
              opacity: pulseBorderAnim,
              borderColor: '#EF4444',
            },
          ]}
          pointerEvents="none"
        />

        {/* Top Emergency Siren Banner & CAD Dispatch Badge */}
        <View style={styles.topHeader}>
          {/* Code Red Status Badge */}
          <View style={styles.severityBadge}>
            <Animated.View
              style={[
                styles.sirenDot,
                { transform: [{ scale: beaconGlowAnim }] },
              ]}
            />
            <ShieldAlert size={moderateScale(15)} color="#DC2626" />
            <Text style={styles.severityBadgeText} numberOfLines={1}>
              {incident.severityLabel || 'BÁO ĐỘNG ĐỎ'}
            </Text>
          </View>

          {/* CAD Dispatch Live Indicator Badge */}
          <View style={styles.cadDispatchBadge}>
            <Radio size={moderateScale(13)} color="#059669" />
            <Text style={styles.cadDispatchBadgeText} numberOfLines={1}>
              {t('staff.cad_dispatch_order', 'LỆNH ĐIỀU ĐỘNG CAD')}
            </Text>
          </View>
        </View>

        {/* Scrollable Content */}
        <ScrollView
          style={styles.scrollBody}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled={true}
          scrollEnabled={!isInteractingWithMap}
        >
          {/* Hero Incident Title Card */}
          <View style={styles.titleCard}>
            <View style={styles.emergencyTagRow}>
              <View style={styles.priorityTag}>
                <Zap size={moderateScale(12)} color="#B45309" />
                <Text style={styles.priorityTagText}>ƯU TIÊN BẬC 1 (TRIAGE T1)</Text>
              </View>
              <Text style={styles.codeText}>{incident.code}</Text>
            </View>

            <Text style={styles.incidentTitle}>{incident.title}</Text>
            <View style={styles.categoryBadgeRow}>
              <View style={[styles.categoryBadge, { backgroundColor: `${categoryMeta.color}15`, borderColor: `${categoryMeta.color}35` }]}>
                <CategoryIcon size={moderateScale(12)} color={categoryMeta.color} />
                <Text style={[styles.categoryBadgeText, { color: categoryMeta.color }]}>
                  {categoryMeta.label}
                </Text>
              </View>
              {!!incident.category && incident.category !== categoryMeta.label ? (
                <Text style={styles.incidentSubtitleDetail}>• {incident.category}</Text>
              ) : null}
            </View>
          </View>

          {/* Quick Metrics Grid (5 Key Metrics) */}
          <View style={styles.metricsGrid}>
            {/* Metric 1: Address */}
            <View style={[styles.metricCard, styles.metricCardFull]}>
              <View style={[styles.metricIconWrap, { backgroundColor: '#FEF2F2' }]}>
                <MapPin size={moderateScale(18)} color="#DC2626" />
              </View>
              <View style={styles.metricTextGroup}>
                <Text style={styles.metricLabel}>ĐỊA CHỈ HIỆN TRƯỜNG</Text>
                <Text style={styles.metricValuePrimary} numberOfLines={2}>
                  {incident.address}
                </Text>
              </View>
            </View>

            {/* Metric 2: Distance */}
            <View style={styles.metricCard}>
              <View style={[styles.metricIconWrap, { backgroundColor: '#F0F9FF' }]}>
                <Navigation size={moderateScale(16)} color="#0284C7" />
              </View>
              <View style={styles.metricTextGroup}>
                <Text style={styles.metricLabel}>KHOẢNG CÁCH</Text>
                <Text style={[styles.metricValue, { color: '#0284C7' }]}>
                  {incident.distanceKm} km
                </Text>
              </View>
            </View>

            {/* Metric 3: ETA */}
            <View style={styles.metricCard}>
              <View style={[styles.metricIconWrap, { backgroundColor: '#ECFDF5' }]}>
                <Clock size={moderateScale(16)} color="#059669" />
              </View>
              <View style={styles.metricTextGroup}>
                <Text style={styles.metricLabel}>ETA DỰ KIẾN</Text>
                <Text style={[styles.metricValue, { color: '#059669' }]}>
                  ~{incident.etaMinutes} phút
                </Text>
              </View>
            </View>

            {/* Metric 4: Assigned Unit */}
            <View style={styles.metricCard}>
              <View style={[styles.metricIconWrap, { backgroundColor: `${vehicleMeta.color}15` }]}>
                <VehicleIcon size={moderateScale(16)} color={vehicleMeta.color} />
              </View>
              <View style={styles.metricTextGroup}>
                <Text style={styles.metricLabel}>{vehicleMeta.label.toUpperCase()}</Text>
                <Text style={styles.metricValueSmall} numberOfLines={1}>
                  {incident.assignedUnit || vehicleMeta.label}
                </Text>
              </View>
            </View>

            {/* Metric 5: Victims */}
            <View style={styles.metricCard}>
              <View style={[styles.metricIconWrap, { backgroundColor: '#FDF2F8' }]}>
                <Users size={moderateScale(16)} color="#DB2777" />
              </View>
              <View style={styles.metricTextGroup}>
                <Text style={styles.metricLabel}>SỐ LƯỢNG NẠN NHÂN</Text>
                <Text style={[styles.metricValue, { color: '#DB2777' }]}>
                  {incident.patientCount} người (Kẹt)
                </Text>
              </View>
            </View>
          </View>

          {/* Interactive Mapbox Map Preview */}
          <View style={styles.mapSection}>
            <View style={styles.mapHeaderRow}>
              <View style={styles.mapTitleGroup}>
                <Radio size={moderateScale(14)} color="#0284C7" />
                <Text style={styles.mapSectionTitle}>LỘ TRÌNH TIẾP CẬN DỰ KIẾN</Text>
              </View>
              <View style={styles.mapHeaderActions}>
                {/* <View style={styles.routePill}>
                  <Text style={styles.routePillText}>Lộ trình nhanh nhất</Text>
                </View> */}

                {/* In-place Expand / Shrink Toggle */}
                {/* <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.expandHeaderBtn}
                  onPress={handleToggleExpandMap}
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessible={true}
                  accessibilityLabel={isMapExpanded ? 'Thu nhỏ bản đồ' : 'Phóng to bản đồ'}
                >
                  {isMapExpanded ? (
                    <Minimize2 size={moderateScale(13)} color="#0284C7" />
                  ) : (
                    <Maximize2 size={moderateScale(13)} color="#0284C7" />
                  )}
                  <Text style={styles.expandHeaderBtnText}>
                    {isMapExpanded ? 'Thu nhỏ' : 'Mở to'}
                  </Text>
                </TouchableOpacity> */}
              </View>
            </View>

            {/* Live Mapbox Container with Dynamic Height */}
            <View
              style={[
                styles.miniMapContainer,
                isMapExpanded && styles.expandedMapContainer,
              ]}
              onTouchStart={() => setIsInteractingWithMap(true)}
              onTouchEnd={() => setIsInteractingWithMap(false)}
              onTouchCancel={() => setIsInteractingWithMap(false)}
            >
              <MapboxView
                ref={mapRef}
                userLatitude={incident.originCoords.latitude}
                userLongitude={incident.originCoords.longitude}
                markers={mapMarkers}
                routeCoordinates={routeCoordinates}
                fitBounds={true}
                interactive={true}
                mapStyle="streets"
                style={styles.mapboxMap}
              />

              {/* Floating Distance Badge on Map */}
              <View style={styles.mapEtaFloatingBadge}>
                <Navigation size={moderateScale(11)} color="#0284C7" />
                <Text style={styles.mapEtaFloatingText}>
                  {routeDistanceKm ?? incident.distanceKm} km • ~{routeEtaMinutes ?? incident.etaMinutes} phút
                </Text>
              </View>

              {trafficJamsOnRoute > 0 ? (
                <View style={[styles.mapRouteStatusBadge, styles.mapRouteStatusWarning]}>
                  <AlertTriangle size={moderateScale(11)} color="#92400E" />
                  <Text style={styles.mapRouteStatusWarningText}>
                    Tuyến đi qua điểm ùn tắc đã xác nhận
                  </Text>
                </View>
              ) : reroutedAroundTrafficJam ? (
                <View style={[styles.mapRouteStatusBadge, styles.mapRouteStatusRerouted]}>
                  <RouteIcon size={moderateScale(11)} color="#065F46" />
                  <Text style={styles.mapRouteStatusReroutedText}>
                    Đã đổi tuyến tránh ùn tắc
                  </Text>
                </View>
              ) : null}

              {/* Floating Map Controls (Zoom In, Zoom Out, Recenter, Fullscreen) */}
              <View style={styles.mapFloatingControls}>
                {/* Fullscreen Modal View */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.mapCtrlBtn}
                  onPress={() => setIsFullscreenMapModal(true)}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Toàn màn hình bản đồ"
                >
                  <Maximize2 size={moderateScale(15)} color="#0F172A" />
                </TouchableOpacity>

                {/* Zoom In (+) */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.mapCtrlBtn}
                  onPress={handleZoomIn}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Phóng to"
                >
                  <Plus size={moderateScale(16)} color="#0F172A" strokeWidth={2.6} />
                </TouchableOpacity>

                {/* Zoom Out (-) */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.mapCtrlBtn}
                  onPress={handleZoomOut}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Thu nhỏ"
                >
                  <Minus size={moderateScale(16)} color="#0F172A" strokeWidth={2.6} />
                </TouchableOpacity>

                {/* Recenter / Fit Bounds */}
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.mapCtrlBtn}
                  onPress={handleFitBounds}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Căn vừa lộ trình"
                >
                  <Crosshair size={moderateScale(15)} color="#DC2626" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* Action Footer Buttons (30% Decline / 70% Accept) */}
        <View style={styles.footerContainer}>
          {/* Secondary Decline Button (30% Width) */}
          <TouchableOpacity
            activeOpacity={0.8}
            style={styles.declineButton}
            onPress={() => setIsRejectModalVisible(true)}
          >
            <X size={moderateScale(18)} color="#DC2626" />
            <Text style={styles.declineButtonText}>Từ Chối</Text>
          </TouchableOpacity>

          {/* Primary CTA Accept Button (70% Width, Min-Height 56px) */}
          <TouchableOpacity
            activeOpacity={0.88}
            style={styles.acceptButton}
            onPress={() => onAccept(incident)}
          >
            <View style={styles.acceptButtonContent}>
              <CheckCircle2 size={moderateScale(22)} color="#FFFFFF" strokeWidth={2.6} />
              <View style={styles.acceptTextGroup}>
                <Text style={styles.acceptButtonText}>CHẤP NHẬN NHIỆM VỤ</Text>
                <Text style={styles.acceptButtonSubtext}>Xuất phát ngay lập tức</Text>
              </View>
            </View>
          </TouchableOpacity>
        </View>

        {/* Modal: Decline Incident with Required Reason & Notes */}
        <StaffRejectModal
          visible={isRejectModalVisible}
          incidentCode={incident.code}
          onClose={() => setIsRejectModalVisible(false)}
          onSubmitReject={async (payload) => {
            setIsRejectModalVisible(false);
            await onDecline(payload);
          }}
        />

        {/* Fullscreen Interactive Map Modal */}
        <Modal
          visible={isFullscreenMapModal}
          animationType="fade"
          transparent={false}
          onRequestClose={() => setIsFullscreenMapModal(false)}
        >
          <View style={[styles.fullscreenMapContainer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
            {/* Header */}
            <View style={styles.fullscreenMapHeader}>
              <View style={styles.fullscreenMapTitleCol}>
                <View style={styles.fullscreenMapTitleRow}>
                  <Radio size={moderateScale(15)} color="#0284C7" />
                  <Text style={styles.fullscreenMapTitle}>LỘ TRÌNH TIẾP CẬN DỰ KIẾN</Text>
                </View>
                <Text style={styles.fullscreenMapSub} numberOfLines={1}>
                  {incident.address || 'Hiện trường sự cố'}
                </Text>
              </View>
              <TouchableOpacity
                activeOpacity={0.8}
                style={styles.fullscreenCloseBtn}
                onPress={() => setIsFullscreenMapModal(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessible={true}
                accessibilityLabel="Đóng toàn màn hình"
              >
                <X size={moderateScale(18)} color="#0F172A" />
              </TouchableOpacity>
            </View>

            {/* Map Body */}
            <View style={styles.fullscreenMapBody}>
              <MapboxView
                ref={fullscreenMapRef}
                userLatitude={incident.originCoords.latitude}
                userLongitude={incident.originCoords.longitude}
                markers={mapMarkers}
                routeCoordinates={routeCoordinates}
                fitBounds={true}
                interactive={true}
                mapStyle="streets"
                style={styles.mapboxMap}
              />

              {/* Floating ETA Badge */}
              <View style={styles.fullscreenEtaBadge}>
                <Navigation size={moderateScale(12)} color="#0284C7" />
                <Text style={styles.fullscreenEtaText}>
                  {incident.distanceKm} km • ~{incident.etaMinutes} phút ({incident.assignedUnit})
                </Text>
              </View>

              {/* Fullscreen Floating Controls */}
              <View style={styles.fullscreenFloatingControls}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.fullscreenCtrlBtn}
                  onPress={() => fullscreenMapRef.current?.zoomIn()}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Phóng to"
                >
                  <Plus size={moderateScale(18)} color="#0F172A" strokeWidth={2.6} />
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.fullscreenCtrlBtn}
                  onPress={() => fullscreenMapRef.current?.zoomOut()}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Thu nhỏ"
                >
                  <Minus size={moderateScale(18)} color="#0F172A" strokeWidth={2.6} />
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  style={styles.fullscreenCtrlBtn}
                  onPress={() => fullscreenMapRef.current?.fitBounds()}
                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                  accessible={true}
                  accessibilityLabel="Căn vừa lộ trình"
                >
                  <Crosshair size={moderateScale(17)} color="#DC2626" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    position: 'relative',
  },
  pulsingGlowFrame: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: moderateScale(3),
    zIndex: 1,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: scale(14),
    paddingTop: verticalScale(4),
    paddingBottom: verticalScale(6),
    gap: scale(8),
  },
  severityBadge: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FECACA',
    borderRadius: moderateScale(20),
    paddingVertical: verticalScale(5),
    paddingHorizontal: scale(10),
    gap: scale(6),
    minWidth: 0,
  },
  sirenDot: {
    width: moderateScale(8),
    height: moderateScale(8),
    borderRadius: moderateScale(4),
    backgroundColor: '#DC2626',
  },
  severityBadgeText: {
    fontSize: moderateScale(10.5),
    fontWeight: '900',
    color: '#DC2626',
    letterSpacing: 0.4,
    flexShrink: 1,
  },
  cadDispatchBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1.5,
    borderColor: '#A7F3D0',
    borderRadius: moderateScale(16),
    paddingVertical: verticalScale(5),
    paddingHorizontal: scale(10),
    gap: scale(5),
    flexShrink: 0,
  },
  cadDispatchBadgeText: {
    fontSize: moderateScale(11),
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.3,
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: scale(14),
    paddingTop: verticalScale(8),
    paddingBottom: verticalScale(16),
  },
  titleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(16),
    padding: moderateScale(14),
    borderWidth: 1,
    borderColor: '#FECACA',
    marginBottom: verticalScale(12),
    shadowColor: '#DC2626',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  emergencyTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: verticalScale(6),
  },
  priorityTag: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingVertical: verticalScale(2.5),
    paddingHorizontal: scale(7),
    borderRadius: moderateScale(4),
    gap: scale(4),
  },
  priorityTagText: {
    fontSize: moderateScale(9.5),
    fontWeight: '800',
    color: '#B45309',
  },
  codeText: {
    fontSize: moderateScale(11),
    fontWeight: '800',
    color: '#DC2626',
    fontFamily: 'monospace',
  },
  incidentTitle: {
    fontSize: moderateScale(17),
    fontWeight: '900',
    color: '#0F172A',
    lineHeight: moderateScale(22),
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  categoryBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    marginTop: verticalScale(6),
    flexWrap: 'wrap',
  },
  categoryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(3),
    borderRadius: moderateScale(6),
    borderWidth: 1,
  },
  categoryBadgeText: {
    fontSize: moderateScale(11),
    fontWeight: '800',
  },
  incidentSubtitleDetail: {
    fontSize: moderateScale(12),
    color: '#64748B',
    fontWeight: '600',
  },
  incidentSubtitle: {
    fontSize: moderateScale(12),
    color: '#475569',
    marginTop: verticalScale(4),
    fontWeight: '600',
  },
  metricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: moderateScale(8),
    marginBottom: verticalScale(12),
  },
  metricCardFull: {
    width: '100%',
  },
  metricCard: {
    flexBasis: '48.5%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(12),
    padding: moderateScale(10),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
    gap: scale(10),
  },
  metricIconWrap: {
    width: moderateScale(34),
    height: moderateScale(34),
    borderRadius: moderateScale(8),
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricTextGroup: {
    flex: 1,
  },
  metricLabel: {
    fontSize: moderateScale(9),
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.4,
  },
  metricValuePrimary: {
    fontSize: moderateScale(12.5),
    fontWeight: '800',
    color: '#0F172A',
    marginTop: verticalScale(2),
  },
  metricValue: {
    fontSize: moderateScale(13),
    fontWeight: '800',
    color: '#0F172A',
    marginTop: verticalScale(1),
  },
  metricValueSmall: {
    fontSize: moderateScale(11.5),
    fontWeight: '700',
    color: '#0F172A',
    marginTop: verticalScale(1),
  },
  mapSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(16),
    padding: moderateScale(12),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 2,
  },
  mapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: verticalScale(8),
  },
  mapTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
  },
  mapSectionTitle: {
    fontSize: moderateScale(11),
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.5,
  },
  routePill: {
    backgroundColor: '#F0F9FF',
    paddingVertical: verticalScale(2),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(10),
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  routePillText: {
    fontSize: moderateScale(9.5),
    fontWeight: '700',
    color: '#0284C7',
  },
  mapHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
  },
  expandHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(3),
    backgroundColor: '#EFF6FF',
    paddingVertical: verticalScale(2.5),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(10),
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  expandHeaderBtnText: {
    fontSize: moderateScale(9.5),
    fontWeight: '700',
    color: '#0284C7',
  },
  miniMapContainer: {
    height: verticalScale(180),
    backgroundColor: '#E2E8F0',
    borderRadius: moderateScale(12),
    position: 'relative',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  expandedMapContainer: {
    height: verticalScale(380),
  },
  mapFloatingControls: {
    position: 'absolute',
    top: verticalScale(8),
    right: scale(8),
    gap: verticalScale(6),
  },
  mapCtrlBtn: {
    width: moderateScale(34),
    height: moderateScale(34),
    borderRadius: moderateScale(17),
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 3,
    elevation: 3,
  },
  fullscreenMapContainer: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  fullscreenMapHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: scale(14),
    paddingVertical: verticalScale(10),
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  fullscreenMapTitleCol: {
    flex: 1,
    paddingRight: scale(10),
  },
  fullscreenMapTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
  },
  fullscreenMapTitle: {
    fontSize: moderateScale(13),
    fontWeight: '800',
    color: '#0F172A',
  },
  fullscreenMapSub: {
    fontSize: moderateScale(11),
    color: '#64748B',
    marginTop: verticalScale(1),
  },
  fullscreenCloseBtn: {
    width: moderateScale(36),
    height: moderateScale(36),
    borderRadius: moderateScale(18),
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullscreenMapBody: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E2E8F0',
  },
  fullscreenEtaBadge: {
    position: 'absolute',
    top: verticalScale(12),
    left: scale(12),
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    paddingVertical: verticalScale(5),
    paddingHorizontal: scale(10),
    borderRadius: moderateScale(8),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15,
    shadowRadius: 4,
    elevation: 3,
  },
  fullscreenEtaText: {
    fontSize: moderateScale(11),
    fontWeight: '800',
    color: '#0284C7',
  },
  fullscreenFloatingControls: {
    position: 'absolute',
    top: verticalScale(12),
    right: scale(12),
    gap: verticalScale(8),
  },
  fullscreenCtrlBtn: {
    width: moderateScale(40),
    height: moderateScale(40),
    borderRadius: moderateScale(20),
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.18,
    shadowRadius: 4,
    elevation: 4,
  },
  mapboxMap: {
    flex: 1,
    borderRadius: moderateScale(12),
  },
  mapEtaFloatingBadge: {
    position: 'absolute',
    top: verticalScale(8),
    left: scale(8),
    backgroundColor: 'rgba(255, 255, 255, 0.94)',
    paddingVertical: verticalScale(3.5),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(8),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.12,
    shadowRadius: 4,
    elevation: 3,
  },
  mapEtaFloatingText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#0284C7',
  },
  footerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: scale(14),
    paddingTop: verticalScale(10),
    paddingBottom: verticalScale(8),
    gap: scale(10),
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.08,
    shadowRadius: 6,
    elevation: 6,
  },
  declineButton: {
    width: '30%',
    height: verticalScale(56),
    borderRadius: moderateScale(14),
    borderWidth: 1.5,
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(2),
  },
  declineButtonText: {
    fontSize: moderateScale(11.5),
    fontWeight: '800',
    color: '#DC2626',
  },
  acceptButton: {
    width: '67%',
    height: verticalScale(56),
    borderRadius: moderateScale(14),
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
    borderWidth: 1.5,
    borderColor: '#34D399',
  },
  acceptButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(8),
  },
  acceptTextGroup: {
    alignItems: 'flex-start',
  },
  acceptButtonText: {
    fontSize: moderateScale(13),
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.6,
  },
  acceptButtonSubtext: {
    fontSize: moderateScale(9.5),
    color: '#D1FAE5',
    fontWeight: '600',
  },
  mapRouteStatusBadge: {
    position: 'absolute',
    bottom: verticalScale(10),
    left: scale(10),
    zIndex: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(4),
    borderRadius: moderateScale(8),
    borderWidth: 1,
  },
  mapRouteStatusWarning: {
    backgroundColor: '#FEF3C7',
    borderColor: '#F59E0B',
  },
  mapRouteStatusWarningText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#92400E',
  },
  mapRouteStatusRerouted: {
    backgroundColor: '#D1FAE5',
    borderColor: '#10B981',
  },
  mapRouteStatusReroutedText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#065F46',
  },
});
