import type { CitizenTracking, MyReportUnitDto, TrackedUnitDto } from '../types/incident';

const INACTIVE_DISPATCH_STATUSES = new Set([
  'PendingDispatch',
  'Completed',
  'Cancelled',
  'Rejected',
]);

const ACTIVE_STAGE_RANK: Record<string, number> = {
  OnScene: 3,
  EnRoute: 2,
  Accepted: 1,
  Dispatched: 0,
};

export function getNormalizedTrackingUnits(tracking?: CitizenTracking | null): TrackedUnitDto[] {
  if (!tracking) return [];
  if (Array.isArray(tracking.units) && tracking.units.length > 0) {
    return tracking.units;
  }
  const hasLegacyUnit = Boolean(
    tracking.rescueUnitId || (tracking.vehicleLat && tracking.vehicleLng && tracking.plateNumber)
  );
  if (!hasLegacyUnit || tracking.dispatchStatus === 'PendingDispatch') {
    return [];
  }
  return [
    {
      assignmentId: `primary-${tracking.incidentId}`,
      rescueUnitId: tracking.rescueUnitId || `veh-${tracking.incidentId}`,
      plateNumber: tracking.plateNumber,
      unitTypeName: tracking.unitTypeName,
      stationName: tracking.stationName,
      stationPhoneNumber: tracking.stationPhoneNumber,
      vehicleLat: tracking.vehicleLat || 0,
      vehicleLng: tracking.vehicleLng || 0,
      lastLocationUpdateAt: tracking.lastLocationUpdateAt,
      routeTrajectory: tracking.routeTrajectory || [],
      isApproximateRoute: tracking.isApproximateRoute,
      distanceKm: tracking.distanceKm || 0,
      estimatedArrivalMinutes: tracking.estimatedArrivalMinutes || 0,
      dispatchStatus: tracking.dispatchStatus,
      dispatchedAt: tracking.dispatchedAt,
      acceptedAt: tracking.acceptedAt,
      arrivedAt: tracking.arrivedAt,
      completedAt: tracking.completedAt,
      notes: tracking.notes,
    },
  ];
}

export function getActiveTrackingUnits(tracking?: CitizenTracking | null): TrackedUnitDto[] {
  return getNormalizedTrackingUnits(tracking).filter(
    (u) => Boolean(u.dispatchStatus) && !INACTIVE_DISPATCH_STATUSES.has(u.dispatchStatus)
  );
}

/**
 * Sự cố chỉ thực sự đóng khi incidentStatus là Completed/Cancelled (BR-14: mọi đội phải hoàn tất),
 * không đóng sớm chỉ vì 1 xe trong nhiều xe đã hoàn thành.
 */
export function isTrackingIncidentClosed(
  incidentStatus?: string | null,
  tracking?: CitizenTracking | null
): boolean {
  if (incidentStatus === 'Completed' || incidentStatus === 'Cancelled') return true;
  if (tracking?.incidentStatus === 'Completed' || tracking?.incidentStatus === 'Cancelled') return true;
  const activeUnits = getActiveTrackingUnits(tracking);
  if (activeUnits.length > 0) return false;
  if (incidentStatus && incidentStatus !== 'Completed' && incidentStatus !== 'Cancelled') return false;
  return tracking?.dispatchStatus === 'Completed' || tracking?.dispatchStatus === 'Cancelled';
}

/**
 * Ưu tiên đơn vị tiến triển nhất (OnScene > EnRoute > Accepted > Dispatched),
 * cùng giai đoạn thì chọn xe gần nhất / ETA ngắn nhất để hiển thị trên banner theo dõi.
 */
export function pickHighlightTrackingUnit(activeUnits: TrackedUnitDto[]): TrackedUnitDto | null {
  if (activeUnits.length === 0) return null;
  return activeUnits.reduce((best, curr) => {
    const bestRank = ACTIVE_STAGE_RANK[best.dispatchStatus] ?? -1;
    const currRank = ACTIVE_STAGE_RANK[curr.dispatchStatus] ?? -1;
    if (currRank !== bestRank) return currRank > bestRank ? curr : best;
    const bestEta = best.dispatchStatus === 'OnScene' ? 0 : best.estimatedArrivalMinutes ?? Number.POSITIVE_INFINITY;
    const currEta = curr.dispatchStatus === 'OnScene' ? 0 : curr.estimatedArrivalMinutes ?? Number.POSITIVE_INFINITY;
    if (currEta !== bestEta) return currEta < bestEta ? curr : best;
    const bestDist = best.distanceKm ?? Number.POSITIVE_INFINITY;
    const currDist = curr.distanceKm ?? Number.POSITIVE_INFINITY;
    return currDist < bestDist ? curr : best;
  });
}

/**
 * Trạng thái tổng hợp qua toàn bộ xe đang hoạt động (tránh kẹt theo xe đầu tiên khi xe chi viện đã đến hiện trường).
 */
export function resolveAggregateDispatchStatus(tracking?: CitizenTracking | null): string | undefined {
  if (!tracking) return undefined;
  const activeUnits = getActiveTrackingUnits(tracking);
  const highlight = pickHighlightTrackingUnit(activeUnits);
  if (highlight?.dispatchStatus) return highlight.dispatchStatus;
  if (tracking.incidentStatus === 'Completed' || tracking.incidentStatus === 'Cancelled') {
    return tracking.incidentStatus;
  }
  return tracking.dispatchStatus;
}

export interface DispatchedUnitsSummary {
  total: number;
  completedCount: number;
  activeCount: number;
  onSceneCount: number;
}

export function summarizeDispatchedUnits(units?: MyReportUnitDto[] | null): DispatchedUnitsSummary {
  const list = Array.isArray(units) ? units : [];
  let completedCount = 0;
  let activeCount = 0;
  let onSceneCount = 0;
  for (const u of list) {
    const st = String(u.status || '');
    if (st === 'Completed') {
      completedCount += 1;
    } else if (st !== 'Cancelled' && st !== 'Rejected') {
      activeCount += 1;
      if (st === 'OnScene') onSceneCount += 1;
    }
  }
  return { total: list.length, completedCount, activeCount, onSceneCount };
}

export function isDuplicateCancellationReason(reason?: string | number | null): boolean {
  const r = String(reason ?? '').toLowerCase();
  return r.includes('duplicate') || r.includes('trùng') || r === '1';
}

/** Chỉ sau khi Operator xác nhận trùng (Cancelled + Duplicate + có sự cố gốc) thì BE mới mở quyền xem/theo dõi sự cố gốc. */
export function isConfirmedDuplicateIncident(
  status?: string | number | null,
  cancellationReason?: string | number | null,
  linkedToIncidentId?: string | null
): boolean {
  return (
    (status === 'Cancelled' || status === 7) &&
    isDuplicateCancellationReason(cancellationReason) &&
    Boolean(linkedToIncidentId)
  );
}

export interface TrafficHotspotBrief {
  id?: string;
  sourceIncidentId?: string | null;
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
  isActive?: boolean;
  status?: string | number | null;
}

function approxDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Kiểm tra sự cố công khai có điểm ùn tắc đang hoạt động (Operator xác nhận ùn tắc tạo điểm trên /api/traffic/active)
 * khớp theo sourceIncidentId hoặc nằm trong bán kính chống trùng 200m quanh tọa độ sự cố.
 */
export function hasActiveTrafficJamNear(
  target?: { id?: string | null; latitude?: number | null; longitude?: number | null } | null,
  hotspots?: readonly TrafficHotspotBrief[] | null,
  radiusMeters = 200
): boolean {
  if (!target || !Array.isArray(hotspots) || hotspots.length === 0) return false;
  const targetId = target.id ? String(target.id).toLowerCase() : '';
  const tLat = typeof target.latitude === 'number' ? target.latitude : NaN;
  const tLng = typeof target.longitude === 'number' ? target.longitude : NaN;
  const hasCoords = Number.isFinite(tLat) && Number.isFinite(tLng) && (tLat !== 0 || tLng !== 0);

  for (const h of hotspots) {
    if (!h) continue;
    if (h.isActive === false) continue;
    const st = String(h.status ?? '').toLowerCase();
    if (st === 'resolved' || st === 'expired' || st === '2' || st === '3') continue;
    if (targetId && h.sourceIncidentId && String(h.sourceIncidentId).toLowerCase() === targetId) {
      return true;
    }
    const hLat = typeof h.latitude === 'number' ? h.latitude : typeof h.lat === 'number' ? h.lat : NaN;
    const hLng = typeof h.longitude === 'number' ? h.longitude : typeof h.lng === 'number' ? h.lng : NaN;
    if (hasCoords && Number.isFinite(hLat) && Number.isFinite(hLng) && (hLat !== 0 || hLng !== 0)) {
      if (approxDistanceMeters(tLat, tLng, hLat, hLng) <= radiusMeters) {
        return true;
      }
    }
  }
  return false;
}

export interface CitizenAreaAlertDisplay {
  category: 'fire' | 'accident' | 'other' | 'unknown';
  title: string;
  area: string;
  headline: string;
  hasTrafficJam: boolean;
  trafficAdvisory: string | null;
  mapTrafficNote: string | null;
  fullPushBody: string;
}

/**
 * Định dạng thông báo sự cố khu vực & popup bản đồ công khai cho người dân:
 * ghi rõ loại sự cố (hỏa hoạn / tai nạn giao thông); chỉ kèm khuyến cáo ùn tắc khi Operator đã xác nhận có ùn tắc.
 */
export function formatCitizenAreaAlert(opts: {
  eventType?: string | number | null;
  area?: string | null;
  rawMessage?: string | null;
  lang?: 'vi' | 'en';
  hasTrafficJam?: boolean;
}): CitizenAreaAlertDisplay {
  const isEn = opts.lang === 'en';
  const hasTrafficJam = Boolean(opts.hasTrafficJam);
  const ev = opts.eventType;
  const evStr = String(ev ?? '').toLowerCase();
  const category: CitizenAreaAlertDisplay['category'] =
    ev === 1 || evStr === 'fireexplosion' || evStr === 'fire'
      ? 'fire'
      : ev === 2 || evStr === 'trafficaccident' || evStr === 'accident'
        ? 'accident'
        : ev === 3 || evStr === 'other'
          ? 'other'
          : 'unknown';

  const rawMsg = (opts.rawMessage || '').trim();
  const genericPrefixRe = /^(?:An incident has been reported at|Có sự cố tại)\s+/i;
  const extractedArea = rawMsg && genericPrefixRe.test(rawMsg)
    ? rawMsg.replace(genericPrefixRe, '').replace(/\.$/, '').trim()
    : '';
  const area = (opts.area || '').trim() || extractedArea;

  const title =
    category === 'fire'
      ? (isEn ? 'Fire Incident Alert' : 'Cảnh báo hỏa hoạn')
      : category === 'accident'
        ? (isEn ? 'Traffic Accident Alert' : 'Cảnh báo tai nạn giao thông')
        : (isEn ? 'Area Incident Alert' : 'Cảnh báo sự cố khu vực');

  let headline: string;
  if (category === 'fire') {
    headline = area
      ? (isEn ? `Fire & explosion reported at ${area}.` : `Có hỏa hoạn tại ${area}.`)
      : (isEn ? 'Fire & explosion reported nearby.' : 'Có hỏa hoạn tại khu vực gần đây.');
  } else if (category === 'accident') {
    headline = area
      ? (isEn ? `Traffic accident reported at ${area}.` : `Có tai nạn giao thông tại ${area}.`)
      : (isEn ? 'Traffic accident reported nearby.' : 'Có tai nạn giao thông tại khu vực gần đây.');
  } else if (area) {
    headline = isEn ? `An incident has been reported at ${area}.` : `Có sự cố tại ${area}.`;
  } else {
    headline = rawMsg || (isEn ? 'An incident has been reported nearby.' : 'Có sự cố tại khu vực gần đây.');
  }

  const trafficAdvisory = hasTrafficJam
    ? (isEn
      ? 'Possible traffic congestion — please limit travel along this route.'
      : 'Có nguy cơ ùn tắc, người dân hạn chế di chuyển qua tuyến đường này.')
    : null;

  const mapTrafficNote = hasTrafficJam
    ? (isEn
      ? 'Risk of traffic congestion on this route'
      : 'Có nguy cơ ùn tắc tại tuyến đường này')
    : null;

  return {
    category,
    title,
    area,
    headline,
    hasTrafficJam,
    trafficAdvisory,
    mapTrafficNote,
    fullPushBody: trafficAdvisory ? `${headline}\n⚠️ ${trafficAdvisory}` : headline,
  };
}
