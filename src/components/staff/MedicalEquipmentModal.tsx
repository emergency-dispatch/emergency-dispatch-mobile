import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import {
  X,
  PackageCheck,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Search,
  Wrench,
  RotateCcw,
  Flame,
  HeartPulse,
  LifeBuoy,
  HardHat,
  Radio,
  Package,
  Truck,
  Building2,
} from 'lucide-react-native';
import { scale, verticalScale, moderateScale } from 'react-native-size-matters';
import {
  equipmentService,
  EquipmentDto,
  EquipmentCategory,
} from '../../services/equipment.service';

interface MedicalEquipmentModalProps {
  visible: boolean;
  onClose: () => void;
  stationId?: string;
  stationName?: string;
  rescueUnitId?: string;
  vehiclePlate?: string;
  teamPlates?: string[];
  initialItems?: EquipmentDto[];
  onEquipmentUpdated?: (items: EquipmentDto[]) => void;
}

type LocationFilter = 'all' | 'team_vehicle' | 'stock';

const CATEGORY_META: Record<
  EquipmentCategory,
  { label: string; color: string; bg: string; icon: React.ComponentType<any> }
> = {
  FireFighting: { label: 'Chữa cháy', color: '#DC2626', bg: '#FEF2F2', icon: Flame },
  Medical: { label: 'Y tế cấp cứu', color: '#E11D48', bg: '#FFF1F2', icon: HeartPulse },
  Rescue: { label: 'Cứu nạn', color: '#EA580C', bg: '#FFF7ED', icon: LifeBuoy },
  Protective: { label: 'Bảo hộ cá nhân', color: '#D97706', bg: '#FFFBEB', icon: HardHat },
  Communication: { label: 'Bộ đàm / Liên lạc', color: '#0284C7', bg: '#F0F9FF', icon: Radio },
  Other: { label: 'Khác', color: '#475569', bg: '#F1F5F9', icon: Package },
};

const QUICK_BREAKDOWN_REASONS = [
  'Hư hỏng vật lý cần sửa chữa',
  'Cần nạp lại / bổ sung vật tư',
  'Sắp hết hạn hoặc lỗi cảm biến',
];

export const MedicalEquipmentModal: React.FC<MedicalEquipmentModalProps> = ({
  visible,
  onClose,
  stationId,
  stationName,
  rescueUnitId,
  vehiclePlate,
  teamPlates,
  initialItems = [],
  onEquipmentUpdated,
}) => {
  const [items, setItems] = useState<EquipmentDto[]>(initialItems);
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [locationTab, setLocationTab] = useState<LocationFilter>('all');
  const [selectedCategory, setSelectedCategory] = useState<EquipmentCategory | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Breakdown report sheet state
  const [reportingItem, setReportingItem] = useState<EquipmentDto | null>(null);
  const [breakdownReason, setBreakdownReason] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const normalizedTeamPlates = useMemo(() => {
    const set = new Set<string>();
    if (vehiclePlate) set.add(vehiclePlate.trim().toLowerCase());
    teamPlates?.forEach((p) => p && set.add(p.trim().toLowerCase()));
    return set;
  }, [vehiclePlate, teamPlates]);

  const isOnTeamVehicle = useCallback(
    (item: EquipmentDto) => {
      if (rescueUnitId && item.rescueUnitId && item.rescueUnitId.toLowerCase() === rescueUnitId.toLowerCase()) {
        return true;
      }
      if (item.rescueUnitPlate && normalizedTeamPlates.has(item.rescueUnitPlate.trim().toLowerCase())) {
        return true;
      }
      return false;
    },
    [rescueUnitId, normalizedTeamPlates]
  );

  const fetchEquipment = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setErrorMsg(null);
      try {
        const data = await equipmentService.listEquipment(
          stationId ? { stationId } : undefined
        );
        setItems(data);
        onEquipmentUpdated?.(data);
      } catch (err: any) {
        setErrorMsg(err?.message || 'Không thể tải danh mục trang thiết bị từ máy chủ.');
      } finally {
        setLoading(false);
      }
    },
    [stationId, onEquipmentUpdated]
  );

  useEffect(() => {
    if (visible) {
      if (initialItems.length > 0 && items.length === 0) {
        setItems(initialItems);
      }
      fetchEquipment(initialItems.length > 0);
    } else {
      setReportingItem(null);
      setBreakdownReason('');
    }
  }, [visible]);

  const stats = useMemo(() => {
    const total = items.length;
    const available = items.filter((i) => i.status === 'Available').length;
    const maintenance = items.filter((i) => i.status === 'Maintenance').length;
    const onVehicle = items.filter(isOnTeamVehicle).length;
    const inStock = items.filter((i) => !i.rescueUnitId && !i.rescueUnitPlate).length;
    return { total, available, maintenance, onVehicle, inStock };
  }, [items, isOnTeamVehicle]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (locationTab === 'team_vehicle' && !isOnTeamVehicle(item)) return false;
      if (locationTab === 'stock' && (item.rescueUnitId || item.rescueUnitPlate)) return false;
      if (selectedCategory !== 'all' && item.category !== selectedCategory) return false;
      if (q) {
        const haystack = `${item.name} ${item.rescueUnitPlate || ''} ${item.notes || ''} ${item.statusNote || ''}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, locationTab, selectedCategory, searchQuery, isOnTeamVehicle]);

  const handleSubmitBreakdown = async () => {
    if (!reportingItem) return;
    const trimmed = breakdownReason.trim();
    if (trimmed.length < 5) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập lý do báo hỏng / bảo trì ít nhất 5 ký tự.');
      return;
    }

    setSubmittingId(reportingItem.id);
    try {
      const updated = await equipmentService.reportBreakdown(reportingItem.id, trimmed);
      const nextList = items.map((x) => (x.id === updated.id ? updated : x));
      setItems(nextList);
      onEquipmentUpdated?.(nextList);
      setReportingItem(null);
      setBreakdownReason('');
    } catch (err: any) {
      Alert.alert('Lỗi cập nhật', err?.message || 'Không thể báo hỏng thiết bị.');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRestoreAvailable = (item: EquipmentDto) => {
    Alert.alert(
      'Xác nhận khôi phục',
      `Đưa "${item.name}" về trạng thái Sẵn sàng tác chiến?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Sẵn sàng',
          onPress: async () => {
            setSubmittingId(item.id);
            try {
              const updated = await equipmentService.restoreAvailable(item.id);
              const nextList = items.map((x) => (x.id === updated.id ? updated : x));
              setItems(nextList);
              onEquipmentUpdated?.(nextList);
            } catch (err: any) {
              Alert.alert('Lỗi', err?.message || 'Không thể khôi phục trạng thái thiết bị.');
            } finally {
              setSubmittingId(null);
            }
          },
        },
      ]
    );
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.backdrop}
      >
        <View style={styles.modalContent}>
          {/* Header */}
          <View style={styles.modalHeader}>
            <View style={styles.headerTitleRow}>
              <View style={styles.titleIconBg}>
                <PackageCheck size={moderateScale(20)} color="#0284C7" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  Vật Tư & Trang Thiết Bị
                </Text>
                <Text style={styles.modalSubtitle} numberOfLines={1}>
                  {stationName || 'Trạm trực'}
                  {vehiclePlate ? ` • Xe ${vehiclePlate}` : ''}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.refreshButton}
                onPress={() => fetchEquipment(false)}
                disabled={loading}
              >
                <RefreshCw size={moderateScale(16)} color="#475569" />
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.closeButton}
                onPress={onClose}
              >
                <X size={moderateScale(18)} color="#475569" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Summary Banner */}
          <View style={styles.summaryBanner}>
            <View style={styles.summaryLeft}>
              <Text style={styles.summaryTitle}>Tình trạng kiểm kê thực tế</Text>
              <View style={styles.summaryCountRow}>
                <Text style={styles.summaryCount}>
                  {stats.available}/{stats.total} Sẵn sàng
                </Text>
                {stats.maintenance > 0 && (
                  <View style={styles.maintenanceCountPill}>
                    <AlertTriangle size={moderateScale(11)} color="#D97706" />
                    <Text style={styles.maintenanceCountText}>
                      {stats.maintenance} bảo trì
                    </Text>
                  </View>
                )}
              </View>
            </View>

            <View
              style={[
                styles.summaryBadge,
                stats.maintenance > 0 && { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
              ]}
            >
              <ShieldCheck
                size={moderateScale(14)}
                color={stats.maintenance > 0 ? '#D97706' : '#059669'}
              />
              <Text
                style={[
                  styles.summaryBadgeText,
                  stats.maintenance > 0 && { color: '#B45309' },
                ]}
              >
                {stats.maintenance > 0 ? 'CÓ BẢO TRÌ' : 'ĐẠT CHUẨN'}
              </Text>
            </View>
          </View>

          {/* Location Tabs & Search */}
          <View style={styles.filterBlock}>
            <View style={styles.locationTabsRow}>
              <TouchableOpacity
                style={[
                  styles.locationTab,
                  locationTab === 'all' && styles.locationTabActive,
                ]}
                onPress={() => setLocationTab('all')}
              >
                <Text
                  style={[
                    styles.locationTabText,
                    locationTab === 'all' && styles.locationTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  Toàn trạm ({stats.total})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.locationTab,
                  locationTab === 'team_vehicle' && styles.locationTabActive,
                ]}
                onPress={() => setLocationTab('team_vehicle')}
              >
                <Truck
                  size={moderateScale(12)}
                  color={locationTab === 'team_vehicle' ? '#FFFFFF' : '#64748B'}
                />
                <Text
                  style={[
                    styles.locationTabText,
                    locationTab === 'team_vehicle' && styles.locationTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  Xe tổ ({stats.onVehicle})
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.locationTab,
                  locationTab === 'stock' && styles.locationTabActive,
                ]}
                onPress={() => setLocationTab('stock')}
              >
                <Building2
                  size={moderateScale(12)}
                  color={locationTab === 'stock' ? '#FFFFFF' : '#64748B'}
                />
                <Text
                  style={[
                    styles.locationTabText,
                    locationTab === 'stock' && styles.locationTabTextActive,
                  ]}
                  numberOfLines={1}
                >
                  Kho ({stats.inStock})
                </Text>
              </TouchableOpacity>
            </View>

            {/* Category Filter Horizontal Chips */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.categoryFilterRow}
            >
              <TouchableOpacity
                style={[
                  styles.catChip,
                  selectedCategory === 'all' && styles.catChipActive,
                ]}
                onPress={() => setSelectedCategory('all')}
              >
                <Text
                  style={[
                    styles.catChipText,
                    selectedCategory === 'all' && styles.catChipTextActive,
                  ]}
                >
                  Tất cả nhóm
                </Text>
              </TouchableOpacity>
              {(Object.keys(CATEGORY_META) as EquipmentCategory[]).map((catKey) => {
                const meta = CATEGORY_META[catKey];
                const active = selectedCategory === catKey;
                return (
                  <TouchableOpacity
                    key={catKey}
                    style={[
                      styles.catChip,
                      active && { backgroundColor: meta.bg, borderColor: meta.color },
                    ]}
                    onPress={() => setSelectedCategory(catKey)}
                  >
                    <Text
                      style={[
                        styles.catChipText,
                        active && { color: meta.color, fontWeight: '800' },
                      ]}
                    >
                      {meta.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            {/* Search Box */}
            <View style={styles.searchBox}>
              <Search size={moderateScale(14)} color="#94A3B8" />
              <TextInput
                style={styles.searchInput}
                placeholder="Tìm thiết bị, biển số xe..."
                placeholderTextColor="#94A3B8"
                value={searchQuery}
                onChangeText={setSearchQuery}
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery('')}>
                  <X size={moderateScale(14)} color="#94A3B8" />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Breakdown Inline Editor Panel (when reporting an item) */}
          {reportingItem && (
            <View style={styles.breakdownBox}>
              <View style={styles.breakdownHeader}>
                <Text style={styles.breakdownTitle} numberOfLines={1}>
                  Báo hỏng / Bảo trì: {reportingItem.name}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setReportingItem(null);
                    setBreakdownReason('');
                  }}
                >
                  <X size={moderateScale(16)} color="#92400E" />
                </TouchableOpacity>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickReasonRow}
              >
                {QUICK_BREAKDOWN_REASONS.map((r) => (
                  <TouchableOpacity
                    key={r}
                    style={styles.quickReasonChip}
                    onPress={() => setBreakdownReason(r)}
                  >
                    <Text style={styles.quickReasonText}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <TextInput
                style={styles.breakdownInput}
                placeholder="Nhập lý do chi tiết (tối thiểu 5 ký tự)..."
                placeholderTextColor="#94A3B8"
                value={breakdownReason}
                onChangeText={setBreakdownReason}
              />

              <TouchableOpacity
                activeOpacity={0.85}
                style={[
                  styles.breakdownSubmitBtn,
                  submittingId === reportingItem.id && { opacity: 0.6 },
                ]}
                onPress={handleSubmitBreakdown}
                disabled={submittingId === reportingItem.id}
              >
                {submittingId === reportingItem.id ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Wrench size={moderateScale(14)} color="#FFFFFF" />
                    <Text style={styles.breakdownSubmitText}>Xác Nhận Chuyển Bảo Trì</Text>
                  </>
                )}
              </TouchableOpacity>
            </View>
          )}

          {/* Equipment List */}
          <ScrollView
            style={styles.scrollList}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {loading && items.length === 0 ? (
              <View style={styles.centerState}>
                <ActivityIndicator size="large" color="#0284C7" />
                <Text style={styles.stateText}>Đang tải dữ liệu vật tư từ máy chủ...</Text>
              </View>
            ) : errorMsg ? (
              <View style={styles.centerState}>
                <AlertTriangle size={moderateScale(30)} color="#DC2626" />
                <Text style={styles.errorStateText}>{errorMsg}</Text>
                <TouchableOpacity
                  style={styles.retryBtn}
                  onPress={() => fetchEquipment(false)}
                >
                  <Text style={styles.retryBtnText}>Thử lại</Text>
                </TouchableOpacity>
              </View>
            ) : filteredItems.length === 0 ? (
              <View style={styles.centerState}>
                <Package size={moderateScale(32)} color="#94A3B8" />
                <Text style={styles.stateText}>
                  Không có vật tư hoặc thiết bị phù hợp bộ lọc.
                </Text>
              </View>
            ) : (
              filteredItems.map((item) => {
                const catMeta = CATEGORY_META[item.category] || CATEGORY_META.Other;
                const CatIcon = catMeta.icon;
                const isAvailable = item.status === 'Available';
                const isBusy = submittingId === item.id;

                return (
                  <View key={item.id} style={styles.equipmentCard}>
                    <View style={styles.cardTopRow}>
                      <View style={[styles.catBadge, { backgroundColor: catMeta.bg }]}>
                        <CatIcon size={moderateScale(12)} color={catMeta.color} />
                        <Text style={[styles.catBadgeText, { color: catMeta.color }]}>
                          {catMeta.label}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.statusPill,
                          isAvailable ? styles.statusPillGreen : styles.statusPillAmber,
                        ]}
                      >
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: isAvailable ? '#10B981' : '#D97706' },
                          ]}
                        />
                        <Text
                          style={[
                            styles.statusPillText,
                            { color: isAvailable ? '#047857' : '#B45309' },
                          ]}
                        >
                          {isAvailable ? 'Sẵn sàng' : 'Đang bảo trì'}
                        </Text>
                      </View>
                    </View>

                    <Text style={styles.itemName}>{item.name}</Text>

                    <View style={styles.metaRow}>
                      <View style={styles.metaChip}>
                        <Text style={styles.metaChipLabel}>SL:</Text>
                        <Text style={styles.metaChipValue}>x{item.quantity}</Text>
                      </View>
                      <View style={styles.metaChip}>
                        <Text style={styles.metaChipLabel}>Vị trí:</Text>
                        <Text style={styles.metaChipValue} numberOfLines={1}>
                          {item.rescueUnitPlate || 'Kho trạm'}
                        </Text>
                      </View>
                    </View>

                    {!!item.notes && (
                      <Text style={styles.itemNote} numberOfLines={2}>
                        Ghi chú: {item.notes}
                      </Text>
                    )}

                    {!isAvailable && !!item.statusNote && (
                      <View style={styles.maintenanceNoteBox}>
                        <AlertTriangle size={moderateScale(12)} color="#B45309" />
                        <Text style={styles.maintenanceNoteText}>
                          Lý do bảo trì: {item.statusNote}
                        </Text>
                      </View>
                    )}

                    <View style={styles.cardActionRow}>
                      {isAvailable ? (
                        <TouchableOpacity
                          activeOpacity={0.75}
                          style={styles.reportBtn}
                          disabled={isBusy}
                          onPress={() => {
                            setReportingItem(item);
                            setBreakdownReason('');
                          }}
                        >
                          <Wrench size={moderateScale(13)} color="#475569" />
                          <Text style={styles.reportBtnText}>Báo Hỏng / Bảo Trì</Text>
                        </TouchableOpacity>
                      ) : (
                        <TouchableOpacity
                          activeOpacity={0.75}
                          style={styles.restoreBtn}
                          disabled={isBusy}
                          onPress={() => handleRestoreAvailable(item)}
                        >
                          {isBusy ? (
                            <ActivityIndicator size="small" color="#059669" />
                          ) : (
                            <>
                              <RotateCcw size={moderateScale(13)} color="#059669" />
                              <Text style={styles.restoreBtnText}>Khôi Phục Sẵn Sàng</Text>
                            </>
                          )}
                        </TouchableOpacity>
                      )}
                    </View>
                  </View>
                );
              })
            )}
          </ScrollView>

          {/* Footer Close Button */}
          <View style={styles.modalFooter}>
            <TouchableOpacity
              activeOpacity={0.85}
              style={styles.doneButton}
              onPress={onClose}
            >
              <CheckCircle2 size={moderateScale(17)} color="#FFFFFF" />
              <Text style={styles.doneButtonText}>Đóng Danh Mục Vật Tư</Text>
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: moderateScale(24),
    borderTopRightRadius: moderateScale(24),
    height: '90%',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingBottom: verticalScale(16),
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: scale(16),
    paddingTop: verticalScale(16),
    paddingBottom: verticalScale(12),
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    gap: scale(8),
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(10),
    flex: 1,
    minWidth: 0,
  },
  titleIconBg: {
    width: moderateScale(38),
    height: moderateScale(38),
    borderRadius: moderateScale(19),
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalTitle: {
    fontSize: moderateScale(15),
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSubtitle: {
    fontSize: moderateScale(11),
    color: '#64748B',
    marginTop: verticalScale(1),
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    flexShrink: 0,
  },
  refreshButton: {
    width: moderateScale(34),
    height: moderateScale(34),
    borderRadius: moderateScale(17),
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButton: {
    width: moderateScale(34),
    height: moderateScale(34),
    borderRadius: moderateScale(17),
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    marginHorizontal: scale(16),
    marginTop: verticalScale(10),
    padding: moderateScale(12),
    borderRadius: moderateScale(12),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: scale(8),
  },
  summaryLeft: {
    flex: 1,
    minWidth: 0,
  },
  summaryTitle: {
    fontSize: moderateScale(11),
    color: '#64748B',
    fontWeight: '600',
  },
  summaryCountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(8),
    marginTop: verticalScale(2),
    flexWrap: 'wrap',
  },
  summaryCount: {
    fontSize: moderateScale(14),
    fontWeight: '800',
    color: '#0284C7',
  },
  maintenanceCountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(3),
    backgroundColor: '#FEF3C7',
    paddingHorizontal: scale(6),
    paddingVertical: verticalScale(1.5),
    borderRadius: moderateScale(6),
  },
  maintenanceCountText: {
    fontSize: moderateScale(10.5),
    fontWeight: '700',
    color: '#B45309',
  },
  summaryBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingVertical: verticalScale(4),
    paddingHorizontal: scale(8),
    borderRadius: moderateScale(8),
    gap: scale(4),
    flexShrink: 0,
  },
  summaryBadgeText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
    color: '#047857',
  },
  filterBlock: {
    paddingHorizontal: scale(16),
    paddingTop: verticalScale(10),
    gap: verticalScale(8),
  },
  locationTabsRow: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: moderateScale(10),
    padding: moderateScale(3),
    gap: scale(4),
  },
  locationTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(4),
    paddingVertical: verticalScale(6),
    borderRadius: moderateScale(8),
  },
  locationTabActive: {
    backgroundColor: '#0F172A',
  },
  locationTabText: {
    fontSize: moderateScale(11),
    fontWeight: '700',
    color: '#64748B',
  },
  locationTabTextActive: {
    color: '#FFFFFF',
  },
  categoryFilterRow: {
    gap: scale(6),
    paddingVertical: verticalScale(2),
  },
  catChip: {
    paddingHorizontal: scale(10),
    paddingVertical: verticalScale(5),
    borderRadius: moderateScale(16),
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  catChipActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  catChipText: {
    fontSize: moderateScale(11),
    fontWeight: '600',
    color: '#475569',
  },
  catChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(8),
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: moderateScale(10),
    paddingHorizontal: scale(10),
    height: verticalScale(36),
  },
  searchInput: {
    flex: 1,
    fontSize: moderateScale(12),
    color: '#0F172A',
    paddingVertical: 0,
  },
  breakdownBox: {
    marginHorizontal: scale(16),
    marginTop: verticalScale(8),
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: moderateScale(12),
    padding: moderateScale(12),
    gap: verticalScale(8),
  },
  breakdownHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: scale(8),
  },
  breakdownTitle: {
    fontSize: moderateScale(12),
    fontWeight: '800',
    color: '#92400E',
    flex: 1,
  },
  quickReasonRow: {
    gap: scale(6),
  },
  quickReasonChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: moderateScale(12),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(4),
  },
  quickReasonText: {
    fontSize: moderateScale(10.5),
    fontWeight: '600',
    color: '#92400E',
  },
  breakdownInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: moderateScale(8),
    paddingHorizontal: scale(10),
    paddingVertical: verticalScale(7),
    fontSize: moderateScale(12),
    color: '#0F172A',
  },
  breakdownSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(6),
    backgroundColor: '#D97706',
    borderRadius: moderateScale(8),
    paddingVertical: verticalScale(8),
  },
  breakdownSubmitText: {
    fontSize: moderateScale(12),
    fontWeight: '800',
    color: '#FFFFFF',
  },
  scrollList: {
    flex: 1,
    marginTop: verticalScale(6),
  },
  scrollContent: {
    paddingHorizontal: scale(16),
    paddingVertical: verticalScale(8),
    gap: verticalScale(10),
  },
  centerState: {
    paddingVertical: verticalScale(40),
    alignItems: 'center',
    justifyContent: 'center',
    gap: verticalScale(10),
  },
  stateText: {
    fontSize: moderateScale(12.5),
    color: '#64748B',
    textAlign: 'center',
  },
  errorStateText: {
    fontSize: moderateScale(12.5),
    color: '#DC2626',
    textAlign: 'center',
    paddingHorizontal: scale(16),
  },
  retryBtn: {
    backgroundColor: '#0284C7',
    paddingHorizontal: scale(14),
    paddingVertical: verticalScale(7),
    borderRadius: moderateScale(8),
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: moderateScale(12),
    fontWeight: '700',
  },
  equipmentCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: moderateScale(12),
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: moderateScale(12),
    gap: verticalScale(8),
    shadowColor: '#64748B',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: scale(8),
  },
  catBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(3),
    borderRadius: moderateScale(6),
  },
  catBadgeText: {
    fontSize: moderateScale(10),
    fontWeight: '800',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(4),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(3),
    borderRadius: moderateScale(10),
  },
  statusPillGreen: {
    backgroundColor: '#ECFDF5',
  },
  statusPillAmber: {
    backgroundColor: '#FFFBEB',
  },
  statusDot: {
    width: moderateScale(6),
    height: moderateScale(6),
    borderRadius: moderateScale(3),
  },
  statusPillText: {
    fontSize: moderateScale(10.5),
    fontWeight: '700',
  },
  itemName: {
    fontSize: moderateScale(14),
    fontWeight: '800',
    color: '#0F172A',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(8),
  },
  metaChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: moderateScale(8),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(5),
    gap: scale(4),
  },
  metaChipLabel: {
    fontSize: moderateScale(10.5),
    color: '#64748B',
    fontWeight: '600',
  },
  metaChipValue: {
    fontSize: moderateScale(11),
    color: '#0F172A',
    fontWeight: '800',
    flexShrink: 1,
  },
  itemNote: {
    fontSize: moderateScale(11),
    color: '#64748B',
  },
  maintenanceNoteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: scale(6),
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: moderateScale(8),
    paddingHorizontal: scale(8),
    paddingVertical: verticalScale(6),
  },
  maintenanceNoteText: {
    fontSize: moderateScale(11),
    color: '#92400E',
    fontWeight: '600',
    flex: 1,
  },
  cardActionRow: {
    paddingTop: verticalScale(2),
  },
  reportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(6),
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: moderateScale(8),
    paddingVertical: verticalScale(7),
  },
  reportBtnText: {
    fontSize: moderateScale(11.5),
    fontWeight: '700',
    color: '#334155',
  },
  restoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: scale(6),
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: moderateScale(8),
    paddingVertical: verticalScale(7),
  },
  restoreBtnText: {
    fontSize: moderateScale(11.5),
    fontWeight: '700',
    color: '#047857',
  },
  modalFooter: {
    paddingHorizontal: scale(16),
    paddingTop: verticalScale(10),
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  doneButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0284C7',
    paddingVertical: verticalScale(12),
    borderRadius: moderateScale(12),
    gap: scale(8),
  },
  doneButtonText: {
    fontSize: moderateScale(13.5),
    fontWeight: '800',
    color: '#FFFFFF',
  },
});
