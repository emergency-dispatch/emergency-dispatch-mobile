import React from 'react';
import {
  Flame,
  Car,
  ShieldAlert,
  AlertCircle,
  Truck,
  Ship,
} from 'lucide-react-native';

export type IncidentCategory = 'fire' | 'accident' | 'other' | 'unknown';

export interface IncidentCategoryMeta {
  category: IncidentCategory;
  label: string;
  labelEn: string;
  color: string;
  bgColor: string;
  borderColor: string;
  icon: React.ComponentType<any>;
}

/**
 * 4 Nhóm sự cố chuẩn theo toàn hệ thống:
 * - fire: Cháy nổ (Flame - Đỏ #DC2626)
 * - accident: Tai nạn (Car - Icon xe hơi nhìn nghiêng đồng bộ theo chuẩn bên người dùng mobile - Cam/Đỏ #F97316)
 * - other: Khác (ShieldAlert - Xanh lam #0891B2)
 * - unknown: Tín hiệu SOS (AlertCircle - Đỏ #DC2626)
 */
export const INCIDENT_CATEGORY_META: Record<IncidentCategory, IncidentCategoryMeta> = {
  fire: {
    category: 'fire',
    label: 'Cháy nổ',
    labelEn: 'Fire & Explosion',
    color: '#DC2626',
    bgColor: '#FEF2F2',
    borderColor: '#FECACA',
    icon: Flame,
  },
  accident: {
    category: 'accident',
    label: 'Tai nạn',
    labelEn: 'Traffic Accident',
    color: '#F97316',
    bgColor: '#FFF7ED',
    borderColor: '#FFEDD5',
    icon: Car,
  },
  other: {
    category: 'other',
    label: 'Khác',
    labelEn: 'Other Emergency',
    color: '#0891B2',
    bgColor: '#ECFEFF',
    borderColor: '#CFFAFE',
    icon: ShieldAlert,
  },
  unknown: {
    category: 'unknown',
    label: 'Tín hiệu SOS',
    labelEn: 'SOS Distress Signal',
    color: '#DC2626',
    bgColor: '#FEF2F2',
    borderColor: '#FECACA',
    icon: AlertCircle,
  },
};

/**
 * Suy đoán IncidentCategory từ eventType, title, hoặc description
 */
export function getIncidentCategoryKey(
  eventType?: string | null,
  title?: string | null,
  description?: string | null
): IncidentCategory {
  if (eventType === 'FireExplosion') return 'fire';
  if (eventType === 'TrafficAccident') return 'accident';
  if (eventType === 'Other') return 'other';

  const text = `${title || ''} ${description || ''}`.toLowerCase();
  if (/cháy|hỏa hoạn|khói|nổ|fire|explosion|chập điện/i.test(text)) return 'fire';
  if (/tai nạn|va chạm|lật xe|đâm xe|traffic|accident|collision/i.test(text)) return 'accident';
  if (/đuối nước|ngập|hóa chất|sạt lở|sập đổ|cứu hộ|cứu nạn|khác/i.test(text)) return 'other';

  return 'unknown';
}

export function resolveIncidentCategory(
  eventType?: string | null,
  title?: string | null,
  description?: string | null
): IncidentCategoryMeta {
  const cat = getIncidentCategoryKey(eventType, title, description);
  return INCIDENT_CATEGORY_META[cat];
}

export interface VehicleTypeMeta {
  code: string;
  label: string;
  labelEn: string;
  color: string;
  icon: React.ComponentType<any>;
}

/**
 * Các loại xe cứu hộ chuẩn theo hệ thống:
 * Trên toàn bộ ứng dụng mobile (cả bên Người dùng - Citizen và bên Nhân viên - Staff),
 * icon xe được đồng bộ sử dụng Lucide Truck (icon xe cứu hộ nhìn ngang)
 * giống như bên người dùng của mobile.
 */
export const RESCUE_UNIT_TYPE_META: Record<string, VehicleTypeMeta> = {
  Ambulance: {
    code: 'Ambulance',
    label: 'Xe cứu thương',
    labelEn: 'Ambulance',
    color: '#DC2626',
    icon: Truck,
  },
  FireTruck: {
    code: 'FireTruck',
    label: 'Xe chữa cháy',
    labelEn: 'Fire Engine',
    color: '#DC2626',
    icon: Truck,
  },
  LadderTruck: {
    code: 'LadderTruck',
    label: 'Xe thang',
    labelEn: 'Ladder Truck',
    color: '#EA580C',
    icon: Truck,
  },
  HeavyRescueVehicle: {
    code: 'HeavyRescueVehicle',
    label: 'Xe cứu hộ',
    labelEn: 'Heavy Rescue',
    color: '#2563EB',
    icon: Truck,
  },
  RescueBoat: {
    code: 'RescueBoat',
    label: 'Cano cứu nạn',
    labelEn: 'Rescue Boat',
    color: '#0284C7',
    icon: Ship,
  },
  PolicePatrol: {
    code: 'PolicePatrol',
    label: 'Xe tuần tra',
    labelEn: 'Police Patrol',
    color: '#475569',
    icon: Truck,
  },
};

/**
 * Phân tích chuỗi unitType hoặc vehicle name/plate để trả về thông tin icon & màu
 */
export function resolveVehicleMeta(unitType?: string | null, vehiclePlateOrModel?: string | null): VehicleTypeMeta {
  const combined = `${unitType || ''} ${vehiclePlateOrModel || ''}`.toLowerCase();

  if (combined.includes('cano') || combined.includes('thuyền') || combined.includes('boat') || combined.includes('tàu')) {
    return RESCUE_UNIT_TYPE_META.RescueBoat;
  }
  if (
    combined.includes('thương') ||
    combined.includes('ambulance') ||
    combined.includes('icu') ||
    combined.includes('cấp cứu') ||
    combined.includes('115') ||
    combined.includes('amb')
  ) {
    return RESCUE_UNIT_TYPE_META.Ambulance;
  }
  if (combined.includes('thang') || combined.includes('ladder')) {
    return RESCUE_UNIT_TYPE_META.LadderTruck;
  }
  if (
    combined.includes('chữa cháy') ||
    combined.includes('pccc') ||
    combined.includes('hỏa') ||
    combined.includes('fire')
  ) {
    return RESCUE_UNIT_TYPE_META.FireTruck;
  }
  if (combined.includes('cảnh sát') || combined.includes('tuần tra') || combined.includes('police')) {
    return RESCUE_UNIT_TYPE_META.PolicePatrol;
  }

  // Mặc định xe cứu hộ (Truck)
  return RESCUE_UNIT_TYPE_META.HeavyRescueVehicle;
}
