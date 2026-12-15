import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Linking,
} from 'react-native';
import {
  Truck,
  Shield,
  X,
  Clock,
  Navigation,
  MapPin,
  Phone,
  AlertTriangle,
  PlusCircle,
  ExternalLink,
  RefreshCw,
  FileText,
  Sparkles,
} from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { incidentService } from '../../services/incident.service';
import { mobileTrackingHub, mobileIncidentHub, MobileHubEvents } from '../../services/signalr.service';
import type { CitizenTracking, IncidentResponseDto } from '../../types/incident';
import { resolveIncidentCategory, resolveVehicleMeta } from '../../utils/incidentFleetMeta';
import {
  getActiveTrackingUnits,
  isTrackingIncidentClosed,
  pickHighlightTrackingUnit,
  resolveAggregateDispatchStatus,
} from '../../utils/citizenTracking';

export interface CitizenTrackingModalProps {
  visible: boolean;
  incidentId: string | null;
  asDuplicateReporter?: boolean;
  onClose: () => void;
  onOpenSupplement?: (incidentId: string) => void;
  onOpenMap?: (incidentId: string) => void;
}

export const CitizenTrackingModal: React.FC<CitizenTrackingModalProps> = ({
  visible,
  incidentId,
  asDuplicateReporter = false,
  onClose,
  onOpenSupplement,
  onOpenMap,
}) => {
  const { t, i18n } = useTranslation();
  const isEn = !i18n.language?.startsWith('vi');

  const [tracking, setTracking] = useState<CitizenTracking | null>(null);
  const [incidentDetail, setIncidentDetail] = useState<IncidentResponseDto | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isForbidden, setIsForbidden] = useState<boolean>(false);
  const stopPollingRef = useRef<boolean>(false);

  const isDuplicateView = Boolean(asDuplicateReporter || incidentDetail?.viewedAsDuplicateReporter);
  const activeUnits = getActiveTrackingUnits(tracking);
  const highlightUnit = pickHighlightTrackingUnit(activeUnits);
  const isIncidentClosed = isTrackingIncidentClosed(incidentDetail?.status, tracking);

  const fetchTracking = useCallback(
    async (isSilent = false) => {
      if (!incidentId || (stopPollingRef.current && isSilent)) return;

      try {
        if (!isSilent) setIsLoading(true);
        const [detailRes, trackRes] = await Promise.allSettled([
          incidentService.getIncidentById(incidentId),
          incidentService.getTracking(incidentId),
        ]);

        if (detailRes.status === 'fulfilled' && detailRes.value) {
          if (detailRes.value.status === 'Completed' || detailRes.value.status === 'Cancelled') {
            stopPollingRef.current = true;
          }
          setIncidentDetail(detailRes.value);
          setIsForbidden(false);
        }

        if (trackRes.status === 'fulfilled' && trackRes.value) {
          const detailStatus = detailRes.status === 'fulfilled' ? detailRes.value?.status : undefined;
          if (isTrackingIncidentClosed(detailStatus, trackRes.value)) {
            stopPollingRef.current = true;
          }
          setTracking(trackRes.value);
          setErrorMsg(null);
          setIsForbidden(false);
        } else if (trackRes.status === 'rejected') {
          const err: any = trackRes.reason;
          const status = err?.response?.status || err?.status;
          const msg =
            err?.response?.data?.message ||
            err?.message ||
            (isEn ? 'Unable to load rescue vehicle dispatch info.' : 'Chưa thể lấy thông tin điều phối xe cứu hộ.');

          if (status === 403 || msg.includes('403') || msg.toLowerCase().includes('không có quyền') || msg.toLowerCase().includes('permission')) {
            stopPollingRef.current = true;
            setIsForbidden(true);
            setErrorMsg(
              isEn
                ? 'This duplicate report has not been confirmed by a dispatcher yet, so the original incident cannot be viewed.'
                : 'Báo cáo chưa được điều phối viên xác nhận trùng nên chưa thể xem sự cố gốc.'
            );
          } else if (detailRes.status === 'fulfilled' && detailRes.value) {
            // Sự cố gốc hợp lệ (đã xác nhận trùng hoặc của mình), chỉ là chưa có xe nhận lệnh
            setTracking(null);
            setErrorMsg(null);
          } else if (!isSilent) {
            setErrorMsg(msg);
          }
        }
      } finally {
        if (!isSilent) setIsLoading(false);
      }
    },
    [incidentId]
  );

  useEffect(() => {
    if (visible && incidentId) {
      stopPollingRef.current = false;
      setIsForbidden(false);
      setErrorMsg(null);
      fetchTracking(false);

      const interval = setInterval(() => {
        if (!stopPollingRef.current) {
          fetchTracking(true);
        }
      }, 3000);

      let isSubscribed = false;
      const subscribeSignalR = async () => {
        try {
          await mobileTrackingHub.start();
          await mobileTrackingHub.invoke('SubscribeIncident', incidentId);
          isSubscribed = true;
        } catch {
          // polling fallback active
        }
        mobileIncidentHub
          .start()
          .then((ok) => {
            if (ok) mobileIncidentHub.invoke('SubscribeIncident', incidentId).catch(() => { });
          })
          .catch(() => { });
      };
      subscribeSignalR();

      const unsubReconnect = mobileTrackingHub.onReconnected(() => {
        mobileTrackingHub.invoke('SubscribeIncident', incidentId).catch(() => { });
        fetchTracking(true);
      });
      const unsubIncReconnect = mobileIncidentHub.onReconnected(() => {
        mobileIncidentHub.invoke('SubscribeIncident', incidentId).catch(() => { });
        fetchTracking(true);
      });
      const unsubLocation = mobileTrackingHub.on(MobileHubEvents.ReceiveRescueUnitLocation, (msg: any) => {
        const targetId = msg?.incidentId || msg?.IncidentId;
        if (targetId && String(targetId).toLowerCase() !== incidentId.toLowerCase()) return;
        const unitId = msg?.rescueUnitId || msg?.RescueUnitId;
        const lat = msg?.latitude ?? msg?.Latitude;
        const lng = msg?.longitude ?? msg?.Longitude;
        if (typeof lat === 'number' && typeof lng === 'number') {
          setTracking((prev) => {
            if (!prev) return prev;
            const nextUnits = Array.isArray(prev.units)
              ? prev.units.map((u) =>
                  unitId && u.rescueUnitId === unitId
                    ? { ...u, vehicleLat: lat, vehicleLng: lng }
                    : u
                )
              : prev.units;
            const updatePrimary = !unitId || !prev.rescueUnitId || prev.rescueUnitId === unitId;
            return {
              ...prev,
              vehicleLat: updatePrimary ? lat : prev.vehicleLat,
              vehicleLng: updatePrimary ? lng : prev.vehicleLng,
              units: nextUnits,
            };
          });
        }
      });
      const unsubAssign = mobileIncidentHub.on(MobileHubEvents.ReceiveAssignmentStatus, (evt: any) => {
        const targetId = evt?.incidentId || evt?.IncidentId;
        if (targetId && String(targetId).toLowerCase() !== incidentId.toLowerCase()) return;
        fetchTracking(true);
      });
      const unsubInc = mobileIncidentHub.on(MobileHubEvents.ReceiveIncidentStatus, (evt: any) => {
        const targetId = evt?.id || evt?.Id || evt?.incidentId || evt?.IncidentId;
        if (targetId && String(targetId).toLowerCase() !== incidentId.toLowerCase()) return;
        const nextStatus = evt?.status || evt?.Status;
        if (nextStatus === 'Completed' || nextStatus === 'Cancelled') {
          stopPollingRef.current = true;
          setIncidentDetail((prev) => (prev ? { ...prev, status: nextStatus } : prev));
        }
        fetchTracking(true);
      });
      const unsubIncUpdate = mobileIncidentHub.on(MobileHubEvents.ReceiveIncidentUpdate, (evt: any) => {
        const targetId = evt?.id || evt?.Id || evt?.incidentId || evt?.IncidentId;
        if (targetId && String(targetId).toLowerCase() !== incidentId.toLowerCase()) return;
        fetchTracking(true);
      });

      return () => {
        clearInterval(interval);
        if (isSubscribed) {
          mobileTrackingHub.invoke('UnsubscribeIncident', incidentId).catch(() => { });
          mobileIncidentHub.invoke('UnsubscribeIncident', incidentId).catch(() => { });
        }
        unsubReconnect();
        unsubIncReconnect();
        unsubLocation();
        unsubAssign();
        unsubInc();
        unsubIncUpdate();
      };
    } else {
      setTracking(null);
      setIncidentDetail(null);
      setIsLoading(true);
      setErrorMsg(null);
      setIsForbidden(false);
      stopPollingRef.current = false;
    }
  }, [visible, incidentId, fetchTracking]);

  if (!visible || !incidentId) return null;

  const incidentCode = incidentDetail?.code || `#INC-${incidentId.slice(0, 8).toUpperCase()}`;

  const getSeverityText = (sev?: string | number | null) => {
    if (sev === 'Level3' || sev === 3) return isEn ? 'Level 3 • Critical' : 'Cấp 3 • Nghiêm trọng';
    if (sev === 'Level2' || sev === 2) return isEn ? 'Level 2 • High' : 'Cấp 2 • Cao';
    if (sev === 'Level1' || sev === 1) return isEn ? 'Level 1 • Low' : 'Cấp 1 • Thấp';
    return isEn ? 'Classifying' : 'Đang phân loại';
  };

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'OnScene':
        return { label: isEn ? 'On Scene' : 'Đã đến hiện trường', bg: '#ECFDF5', text: '#059669', border: '#A7F3D0' };
      case 'EnRoute':
        return { label: isEn ? 'En Route' : 'Đang di chuyển tới', bg: '#EFF6FF', text: '#2563EB', border: '#BFDBFE' };
      case 'Accepted':
        return { label: isEn ? 'Mission Accepted' : 'Đã nhận nhiệm vụ', bg: '#F5F3FF', text: '#7C3AED', border: '#DDD6FE' };
      case 'InProgress':
        return { label: isEn ? 'Rescue In Progress' : 'Đang cứu hộ', bg: '#ECFDF5', text: '#059669', border: '#A7F3D0' };
      case 'Dispatched':
      case 'Escalated':
        return { label: isEn ? 'Dispatched • Awaiting Crew' : 'Đã điều phối • Chờ đội nhận lệnh', bg: '#F5F3FF', text: '#7C3AED', border: '#DDD6FE' };
      case 'Verified':
        return { label: isEn ? 'Verified' : 'Đã tiếp nhận', bg: '#EFF6FF', text: '#2563EB', border: '#BFDBFE' };
      case 'Pending':
      case 'AiProcessing':
      case 'AiProcessed':
        return { label: isEn ? 'Pending Verification' : 'Chờ tiếp nhận', bg: '#FEF3C7', text: '#B45309', border: '#FDE68A' };
      case 'PendingDispatch':
        return { label: isEn ? 'Awaiting Dispatch Acceptance' : 'Đang chờ đội nhận lệnh', bg: '#FEF3C7', text: '#D97706', border: '#FDE68A' };
      case 'Completed':
        return { label: isEn ? 'Completed' : 'Đã hoàn thành', bg: '#F1F5F9', text: '#475569', border: '#CBD5E1' };
      case 'Cancelled':
        return { label: isEn ? 'Cancelled' : 'Đã hủy', bg: '#FEF2F2', text: '#DC2626', border: '#FECACA' };
      default:
        return { label: isEn ? 'Pending Verification' : 'Chờ tiếp nhận', bg: '#FEF3C7', text: '#B45309', border: '#FDE68A' };
    }
  };

  const effectiveIncidentStatus = tracking?.incidentStatus || incidentDetail?.status;
  const aggregateDispatchStatus = resolveAggregateDispatchStatus(tracking);
  const effectiveBadgeKey =
    activeUnits.length > 0 && aggregateDispatchStatus && aggregateDispatchStatus !== 'PendingDispatch'
      ? aggregateDispatchStatus
      : effectiveIncidentStatus;
  const statusBadge = getStatusBadge(effectiveBadgeKey);

  const handleCallHotline = () => {
    const phone = highlightUnit?.stationPhoneNumber || tracking?.stationPhoneNumber || '114';
    Linking.openURL(`tel:${phone}`).catch(() => { });
  };

  const vehicleMeta = resolveVehicleMeta(
    highlightUnit?.unitTypeName || tracking?.unitTypeName,
    highlightUnit?.plateNumber || tracking?.plateNumber
  );
  const VehicleIcon = vehicleMeta.icon;
  const categoryMeta = resolveIncidentCategory(
    incidentDetail?.eventType,
    tracking?.incidentTitle || incidentDetail?.title
  );
  const CategoryIcon = categoryMeta.icon;

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="slide"
      statusBarTranslucent={true}
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={styles.modalHeaderTitleGroup}>
              <View style={[styles.truckIconBadge, { backgroundColor: `${vehicleMeta.color}15` }]}>
                <VehicleIcon size={18} color={vehicleMeta.color} />
              </View>
              <View>
                <Text style={styles.modalTitle}>
                  {t('reports.tracking_modal_title', 'Thông Tin Sự Cố & Điều Phối')}
                </Text>
                <Text style={styles.modalSubtitle}>{incidentCode}</Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.modalCloseBtn}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <X size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          {/* Body */}
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {isLoading && !tracking && !incidentDetail ? (
              <View style={styles.loadingWrap}>
                <ActivityIndicator size="large" color="#DC2626" />
                <Text style={styles.loadingText}>
                  {t('reports.loading_tracking', 'Đang tải thông tin xe cứu hộ...')}
                </Text>
              </View>
            ) : errorMsg && !tracking && !incidentDetail ? (
              <View style={styles.errorWrap}>
                <AlertTriangle size={24} color={isForbidden ? '#D97706' : '#DC2626'} />
                <Text style={[styles.errorTitle, isForbidden && { color: '#B45309' }]}>
                  {isForbidden
                    ? (isEn ? 'Tracking Access Restricted' : 'Giới hạn quyền theo dõi')
                    : (isEn ? 'Unable to Load Dispatch Info' : 'Không thể tải thông tin điều phối')}
                </Text>
                <Text style={[styles.errorText, isForbidden && { color: '#92400E' }]}>
                  {errorMsg}
                </Text>
                <View style={styles.errorActions}>
                  <TouchableOpacity
                    style={styles.retryBtn}
                    onPress={() => fetchTracking(false)}
                    activeOpacity={0.8}
                  >
                    <RefreshCw size={13} color="#475569" />
                    <Text style={styles.retryBtnText}>{isEn ? 'Retry' : 'Thử lại'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.callStationSmallBtn}
                    onPress={handleCallHotline}
                    activeOpacity={0.8}
                  >
                    <Phone size={13} color="#FFFFFF" />
                    <Text style={styles.callStationSmallBtnText}>{isEn ? 'Call 114' : 'Gọi 114'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.trackingContent}>
                {/* Warning banner if forbidden warning present on loaded data */}
                {errorMsg && (
                  <View style={styles.warningBanner}>
                    <AlertTriangle size={14} color="#D97706" />
                    <Text style={styles.warningBannerText}>{errorMsg}</Text>
                  </View>
                )}

                {/* Redacted Original Incident Summary Card */}
                {isIncidentClosed ? (
                  <View style={styles.infoCard}>
                    <View style={styles.infoCardHeader}>
                      <Shield size={14} color="#64748B" />
                      <Text style={styles.infoCardTitle}>
                        {(incidentDetail?.status === 'Cancelled' || tracking?.incidentStatus === 'Cancelled')
                          ? (isEn ? 'INCIDENT CANCELLED' : 'SỰ CỐ ĐÃ BỊ HỦY')
                          : (isEn ? 'INCIDENT COMPLETED' : 'SỰ CỐ ĐÃ HOÀN THÀNH')}
                      </Text>
                    </View>
                    <Text style={styles.notesText}>
                      {isEn ? 'Live rescue vehicle tracking session has ended.' : 'Phiên theo dõi xe cứu hộ trực tiếp đã kết thúc.'}
                    </Text>
                  </View>
                ) : tracking && activeUnits.length > 0 && highlightUnit ? (
                  <>
                    {/* Hero Telemetry Status Box */}
                    <View style={styles.heroStatusBox}>
                      <View style={styles.heroStatusRow}>
                        <Text style={styles.heroStatusLabel}>
                          {activeUnits.length > 1
                            ? (isEn ? `RESCUE PROGRESS (${activeUnits.length} UNITS)` : `TIẾN ĐỘ ỨNG CỨU (${activeUnits.length} XE)`)
                            : (isEn ? 'RESCUE PROGRESS' : 'TIẾN ĐỘ ỨNG CỨU')}
                        </Text>
                        <View
                          style={[
                            styles.heroStatusBadge,
                            { backgroundColor: statusBadge.bg, borderColor: statusBadge.border },
                          ]}
                        >
                          <Text style={[styles.heroStatusBadgeText, { color: statusBadge.text }]}>
                            {statusBadge.label}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.heroStatsGrid}>
                        <View style={styles.heroStatItem}>
                          <View style={styles.heroStatLabelWrap}>
                            <Clock size={12} color="#D97706" />
                            <Text style={styles.heroStatLabel}>{isEn ? 'ESTIMATED (ETA)' : 'DỰ KIẾN (ETA)'}</Text>
                          </View>
                          <Text style={styles.heroStatValue}>
                            {highlightUnit.dispatchStatus === 'OnScene' ? (
                              <Text style={{ color: '#059669' }}>{isEn ? 'On Scene' : 'Đã tới'}</Text>
                            ) : (
                              <>
                                ~{highlightUnit.estimatedArrivalMinutes || tracking.estimatedArrivalMinutes || 1}{' '}
                                <Text style={styles.heroStatUnit}>{isEn ? 'min' : 'phút'}</Text>
                              </>
                            )}
                          </Text>
                        </View>

                        <View style={styles.heroStatItem}>
                          <View style={styles.heroStatLabelWrap}>
                            <Navigation size={12} color="#0284C7" />
                            <Text style={styles.heroStatLabel}>{isEn ? 'DISTANCE' : 'KHOẢNG CÁCH'}</Text>
                          </View>
                          <Text style={[styles.heroStatValue, { color: '#0284C7' }]}>
                            {highlightUnit.dispatchStatus === 'OnScene'
                              ? '0.0'
                              : (highlightUnit.distanceKm ?? tracking.distanceKm ?? 0).toFixed(1)}{' '}
                            <Text style={styles.heroStatUnit}>km</Text>
                          </Text>
                        </View>
                      </View>
                    </View>

                    {/* Rescue Vehicle Info Card(s) — hiển thị đầy đủ cả đội chính lẫn đội chi viện */}
                    <View style={styles.infoCard}>
                      <View style={styles.infoCardHeader}>
                        <VehicleIcon size={14} color={vehicleMeta.color} />
                        <Text style={styles.infoCardTitle}>
                          {activeUnits.length > 1
                            ? (isEn ? `RESPONDING UNITS (${activeUnits.length})` : `PHƯƠNG TIỆN ĐANG ỨNG CỨU (${activeUnits.length})`)
                            : (isEn ? 'RESCUE VEHICLE' : 'PHƯƠNG TIỆN ỨNG CỨU')}
                        </Text>
                      </View>
                      {activeUnits.map((unit, idx) => {
                        const unitMeta = resolveVehicleMeta(unit.unitTypeName, unit.plateNumber);
                        const unitBadge = getStatusBadge(unit.dispatchStatus);
                        return (
                          <View
                            key={unit.assignmentId || unit.rescueUnitId || String(idx)}
                            style={idx > 0 ? styles.unitDivider : undefined}
                          >
                            <View style={styles.infoRow}>
                              <View style={styles.unitPlateGroup}>
                                <Text style={styles.plateBadge}>
                                  {unit.plateNumber || (isEn ? 'Rescue Unit' : 'Xe cứu hộ')}
                                </Text>
                                {activeUnits.length > 1 && (
                                  <View
                                    style={[
                                      styles.unitStatusPill,
                                      { backgroundColor: unitBadge.bg, borderColor: unitBadge.border },
                                    ]}
                                  >
                                    <Text style={[styles.unitStatusPillText, { color: unitBadge.text }]}>
                                      {unitBadge.label}
                                    </Text>
                                  </View>
                                )}
                              </View>
                              {activeUnits.length > 1 && unit.dispatchStatus !== 'OnScene' && (
                                <Text style={styles.unitMiniEta}>
                                  ~{unit.estimatedArrivalMinutes || 1}{isEn ? 'm' : 'p'}
                                </Text>
                              )}
                            </View>
                            <View style={styles.infoRow}>
                              <Text style={styles.infoLabel}>{isEn ? 'Vehicle Type' : 'Chủng loại'}</Text>
                              <Text style={styles.infoValue}>
                                {unit.unitTypeName || unitMeta.label}
                              </Text>
                            </View>
                            <View style={styles.infoRow}>
                              <Text style={styles.infoLabel}>{isEn ? 'Assigned Station' : 'Đơn vị phụ trách'}</Text>
                              <Text style={styles.infoValue} numberOfLines={1}>
                                {unit.stationName || tracking.stationName || (isEn ? 'CAD Command Center' : 'Trung tâm Chỉ huy CAD')}
                              </Text>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </>
                ) : (
                  <View style={styles.infoCard}>
                    <View style={styles.infoCardHeader}>
                      <VehicleIcon size={14} color="#D97706" />
                      <Text style={styles.infoCardTitle}>{isEn ? 'RESCUE DISPATCH' : 'ĐIỀU PHỐI XE CỨU HỘ'}</Text>
                    </View>
                    <Text style={styles.notesText}>
                      {effectiveIncidentStatus === 'InProgress'
                        ? (isEn
                          ? 'Incident is still in progress. Waiting for the next assigned / backup rescue crew to confirm.'
                          : 'Sự cố vẫn đang được xử lý. Đang chờ đội cứu hộ / chi viện tiếp theo xác nhận nhận lệnh.')
                        : (isEn
                          ? 'No rescue team has accepted yet. Vehicle location and route will appear automatically once dispatched.'
                          : 'Chưa có tổ cứu hộ nhận lệnh. Vị trí xe và lộ trình sẽ tự động hiển thị ngay khi đội cứu hộ xác nhận xuất phát.')}
                    </Text>
                  </View>
                )}

                {/* Incident Location Card */}
                <View style={styles.infoCard}>
                  <View style={styles.infoCardHeader}>
                    <MapPin size={14} color="#DC2626" />
                    <Text style={styles.infoCardTitle}>{isEn ? 'INCIDENT LOCATION' : 'ĐỊA ĐIỂM SỰ CỐ'}</Text>
                  </View>
                  <Text style={styles.addressText} numberOfLines={3}>
                    {tracking?.incidentAddress || incidentDetail?.locationAddress || (isEn ? 'Updating address...' : 'Đang cập nhật địa chỉ...')}
                  </Text>
                  {(tracking?.incidentTitle || incidentDetail?.title) ? (
                    <Text style={styles.notesText} numberOfLines={2}>
                      {tracking?.incidentTitle || incidentDetail?.title}
                    </Text>
                  ) : null}
                </View>
              </View>
            )}
          </ScrollView>

          {/* Action Footer */}
          <View style={styles.actionFooter}>
            <View style={styles.footerRow}>
              {onOpenSupplement && !isDuplicateView && !isIncidentClosed && (
                <TouchableOpacity
                  style={styles.supplementBtn}
                  onPress={() => onOpenSupplement(incidentId)}
                  activeOpacity={0.8}
                >
                  <PlusCircle size={15} color="#0284C7" />
                  <Text style={styles.supplementBtnText}>{isEn ? 'Add Details' : 'Bổ sung thông tin'}</Text>
                </TouchableOpacity>
              )}

              {onOpenMap && !isIncidentClosed && (
                <TouchableOpacity
                  style={styles.openMapBtn}
                  onPress={() => onOpenMap(incidentId)}
                  activeOpacity={0.8}
                >
                  <ExternalLink size={15} color="#4F46E5" />
                  <Text style={styles.openMapBtnText}>{isEn ? 'Open Full Map' : 'Xem bản đồ lớn'}</Text>
                </TouchableOpacity>
              )}
            </View>

            <TouchableOpacity
              style={styles.callStationBtn}
              onPress={handleCallHotline}
              activeOpacity={0.8}
            >
              <Phone size={15} color="#FFFFFF" />
              <Text style={styles.callStationBtnText}>
                {isEn ? 'Call Station Hotline' : 'Gọi Tổng Đài Trạm'} ({tracking?.stationPhoneNumber || '114'})
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.closeDoneBtn}
              onPress={onClose}
              activeOpacity={0.8}
            >
              <Text style={styles.closeDoneBtnText}>{isEn ? 'Close' : 'Đóng cửa sổ'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  modalCard: {
    width: '100%',
    maxHeight: '88%',
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 20,
    elevation: 12,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  modalHeaderTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  truckIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#DC2626',
    fontFamily: 'monospace',
    marginTop: 1,
  },
  modalCloseBtn: {
    padding: 6,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  scrollContent: {
    padding: 18,
  },
  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 12.5,
    color: '#64748B',
    fontWeight: '600',
  },
  errorWrap: {
    padding: 18,
    borderRadius: 14,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    alignItems: 'center',
    gap: 8,
    marginVertical: 10,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#DC2626',
  },
  errorText: {
    fontSize: 12,
    color: '#991B1B',
    textAlign: 'center',
    lineHeight: 18,
  },
  errorActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#475569',
  },
  callStationSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#DC2626',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  callStationSmallBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  warningBannerText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '600',
    color: '#B45309',
    lineHeight: 16,
  },
  trackingContent: {
    gap: 12,
  },
  heroStatusBox: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 15,
    gap: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  heroStatusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroStatusLabel: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  heroStatusBadge: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  heroStatusBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  heroStatsGrid: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
  },
  heroStatItem: {
    flex: 1,
  },
  heroStatLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  heroStatLabel: {
    fontSize: 10,
    color: '#64748B',
    fontWeight: '700',
  },
  heroStatValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#D97706',
    marginTop: 2,
  },
  heroStatUnit: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  infoCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 13,
    gap: 8,
  },
  infoCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 6,
  },
  infoCardTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  infoLabel: {
    fontSize: 12,
    color: '#64748B',
    fontWeight: '500',
  },
  infoValue: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    maxWidth: '65%',
  },
  plateBadge: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0F172A',
    fontFamily: 'monospace',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  unitDivider: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 8,
    marginTop: 4,
    gap: 6,
  },
  unitPlateGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  unitStatusPill: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  unitStatusPillText: {
    fontSize: 10,
    fontWeight: '800',
  },
  unitMiniEta: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D97706',
    marginLeft: 6,
  },
  addressText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#1E293B',
    lineHeight: 18,
  },
  notesText: {
    fontSize: 11.5,
    color: '#64748B',
    fontStyle: 'italic',
  },
  actionFooter: {
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
    gap: 8,
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8,
  },
  supplementBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#F0F9FF',
    borderWidth: 1,
    borderColor: '#BAE6FD',
    borderRadius: 12,
    paddingVertical: 10,
  },
  supplementBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0284C7',
  },
  openMapBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 12,
    paddingVertical: 10,
  },
  openMapBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4F46E5',
  },
  callStationBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 11,
  },
  callStationBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12.5,
  },
  closeDoneBtn: {
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  closeDoneBtnText: {
    color: '#64748B',
    fontWeight: '700',
    fontSize: 12,
  },
});

