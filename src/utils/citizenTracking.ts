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
