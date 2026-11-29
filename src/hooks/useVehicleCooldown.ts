import { useEffect, useMemo, useState } from 'react';
import {
  DispatchAssignmentResponseDto,
  MyTeamDto,
  RescueUnitDetailDto,
} from '../types/dispatch';
import { mobileIncidentHub, MobileHubEvents } from '../services/signalr.service';

/** BR-27: Mặc định xe hồi sức 5 phút (300 giây) sau khi hoàn tất nghiệm thu ca trực. */
export const DEFAULT_VEHICLE_RECOVERY_MS = 5 * 60 * 1000;
const DEFAULT_VEHICLE_RECOVERY_SECONDS = Math.round(DEFAULT_VEHICLE_RECOVERY_MS / 1000);

interface CachedUnitCooldown {
  unitId?: string;
  plateNumber?: string;
  status: string;
  untilMs: number | null;
  sinceMs: number;
  totalSeconds: number;
  source: 'signalr' | 'local';
  receivedAt: number;
}

const unitCooldownCache = new Map<string, CachedUnitCooldown>();
const cacheListeners = new Set<() => void>();

function notifyCooldownCache() {
  cacheListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore
    }
  });
}

export function normalizeRescueUnitStatus(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    switch (raw) {
      case 0:
        return 'Available';
      case 1:
        return 'Dispatched';
      case 2:
        return 'OnScene';
      case 3:
        return 'Returning';
      case 4:
        return 'Maintenance';
      case 5:
        return 'CoolDown';
      case 6:
        return 'OutOfService';
      default:
        return String(raw);
    }
  }
  const s = String(raw).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === '0' || lower === 'available') return 'Available';
  if (lower === '1' || lower === 'dispatched') return 'Dispatched';
  if (lower === '2' || lower === 'onscene') return 'OnScene';
  if (lower === '3' || lower === 'returning') return 'Returning';
  if (lower === '4' || lower === 'maintenance') return 'Maintenance';
  if (lower === '5' || lower === 'cooldown') return 'CoolDown';
  if (lower === '6' || lower === 'outofservice') return 'OutOfService';
  return s;
}

export function formatCooldownTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Gọi ngay sau khi nhân viên nộp biên bản nghiệm thu thành công để hiển thị đếm ngược hồi sức tức thì.
 */
export function markVehicleCooldownStarted(unitId?: string | null, plateNumber?: string | null) {
  const now = Date.now();
  const entry: CachedUnitCooldown = {
    unitId: unitId || undefined,
    plateNumber: plateNumber || undefined,
    status: 'CoolDown',
    untilMs: now + DEFAULT_VEHICLE_RECOVERY_MS,
    sinceMs: now,
    totalSeconds: DEFAULT_VEHICLE_RECOVERY_SECONDS,
    source: 'local',
    receivedAt: now,
  };
  if (unitId) unitCooldownCache.set(unitId.toLowerCase(), entry);
  if (plateNumber) unitCooldownCache.set(`plate:${plateNumber.toLowerCase()}`, entry);
  if (!unitId && !plateNumber) unitCooldownCache.set('default', entry);
  notifyCooldownCache();
}

let isHubSubscribed = false;
function ensureUnitStatusHubListener() {
  if (isHubSubscribed) return;
  isHubSubscribed = true;
  mobileIncidentHub.on(MobileHubEvents.ReceiveRescueUnitStatus, (evt: any) => {
    const unitId = String(evt?.rescueUnitId || evt?.RescueUnitId || '').trim();
    const plateNumber = String(evt?.plateNumber || evt?.PlateNumber || '').trim();
    const status = normalizeRescueUnitStatus(evt?.status ?? evt?.Status);
    if (!status) return;

    const rawUntil = evt?.coolDownUntil ?? evt?.CoolDownUntil;
    const parsedUntil = rawUntil ? Date.parse(rawUntil) : NaN;
    const now = Date.now();

    const untilMs =
      status === 'CoolDown'
        ? Number.isFinite(parsedUntil)
          ? parsedUntil
          : now + DEFAULT_VEHICLE_RECOVERY_MS
        : null;
    const totalSeconds =
      untilMs && untilMs > now
        ? Math.max(60, Math.ceil((untilMs - now) / 1000))
        : DEFAULT_VEHICLE_RECOVERY_SECONDS;

    const entry: CachedUnitCooldown = {
      unitId: unitId || undefined,
      plateNumber: plateNumber || undefined,
      status,
      untilMs,
      sinceMs: now,
      totalSeconds,
      source: 'signalr',
      receivedAt: now,
    };
    if (unitId) unitCooldownCache.set(unitId.toLowerCase(), entry);
    if (plateNumber) unitCooldownCache.set(`plate:${plateNumber.toLowerCase()}`, entry);
    notifyCooldownCache();
  });
}

export interface UseVehicleCooldownOptions {
  assignments?: DispatchAssignmentResponseDto[];
  myTeam?: MyTeamDto | null;
  rescueUnit?: RescueUnitDetailDto | null;
  rescueUnitId?: string | null;
  vehiclePlate?: string | null;
}

export interface VehicleCooldownState {
  isCoolingDown: boolean;
  remainingSeconds: number;
  totalSeconds: number;
  coolDownUntilMs: number | null;
  progress: number;
  formattedTimer: string;
  normalizedVehicleStatus: string | null;
}

export function useVehicleCooldown({
  assignments = [],
  myTeam,
  rescueUnit,
  rescueUnitId,
  vehiclePlate,
}: UseVehicleCooldownOptions): VehicleCooldownState {
  const [cacheVersion, setCacheVersion] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    ensureUnitStatusHubListener();
    const onUpdate = () => setCacheVersion((v) => v + 1);
    cacheListeners.add(onUpdate);
    return () => {
      cacheListeners.delete(onUpdate);
    };
  }, []);

  // Tìm xe tương ứng của tổ từ myTeam.stationVehicles hoặc rescueUnit
  const targetUnitIds = useMemo(() => {
    const ids = new Set<string>();
    myTeam?.myTeamRescueUnitIds?.forEach((id) => id && ids.add(id.toLowerCase()));
    if (myTeam?.myTeamRescueUnitId) ids.add(myTeam.myTeamRescueUnitId.toLowerCase());
    if (rescueUnit?.id) ids.add(rescueUnit.id.toLowerCase());
    if (rescueUnitId) ids.add(rescueUnitId.toLowerCase());
    return ids;
  }, [myTeam?.myTeamRescueUnitIds, myTeam?.myTeamRescueUnitId, rescueUnit?.id, rescueUnitId]);

  const targetPlates = useMemo(() => {
    const plates = new Set<string>();
    myTeam?.myTeamRescueUnitPlates?.forEach((p) => p && plates.add(p.toLowerCase()));
    if (myTeam?.myTeamRescueUnitPlate) plates.add(myTeam.myTeamRescueUnitPlate.toLowerCase());
    if (rescueUnit?.plateNumber) plates.add(rescueUnit.plateNumber.toLowerCase());
    if (vehiclePlate) plates.add(vehiclePlate.toLowerCase());
    return plates;
  }, [myTeam?.myTeamRescueUnitPlates, myTeam?.myTeamRescueUnitPlate, rescueUnit?.plateNumber, vehiclePlate]);

  const matchedStationVehicle = useMemo(() => {
    const vehicles = myTeam?.stationVehicles;
    if (!vehicles || vehicles.length === 0) return null;
    return (
      vehicles.find((v) => v.id && targetUnitIds.has(v.id.toLowerCase())) ||
      vehicles.find((v) => v.plateNumber && targetPlates.has(v.plateNumber.toLowerCase())) ||
      null
    );
  }, [myTeam?.stationVehicles, targetUnitIds, targetPlates]);

  // Lấy cached SignalR/local cooldown cho xe của tổ
  const cachedEntry = useMemo(() => {
    for (const id of targetUnitIds) {
      const hit = unitCooldownCache.get(id);
      if (hit) return hit;
    }
    for (const p of targetPlates) {
      const hit = unitCooldownCache.get(`plate:${p}`);
      if (hit) return hit;
    }
    return unitCooldownCache.get('default') || null;
  }, [targetUnitIds, targetPlates, cacheVersion]);

  // Tìm thời điểm hoàn tất nhiệm vụ gần nhất (giống Web FE StaffStandbyView)
  const latestCompletedAtMs = useMemo(() => {
    let latest = 0;
    for (const a of assignments) {
      if (a.status !== 'Completed' || !a.completedAt) continue;
      const t = Date.parse(a.completedAt);
      if (Number.isFinite(t) && t > latest) {
        latest = t;
      }
    }
    return latest > 0 ? latest : null;
  }, [assignments]);

  const hasActiveOrDispatchedMission = useMemo(
    () =>
      assignments.some(
        (a) =>
          a.status === 'Dispatched' ||
          a.status === 'Accepted' ||
          a.status === 'EnRoute' ||
          a.status === 'OnScene'
      ),
    [assignments]
  );

  const apiVehicleStatus = normalizeRescueUnitStatus(
    rescueUnit?.statusName ?? rescueUnit?.status ?? matchedStationVehicle?.status
  );

  // Kết hợp trạng thái API và SignalR/local cache
  const isFreshLocalCooldown =
    cachedEntry?.status === 'CoolDown' && nowMs - cachedEntry.receivedAt < 10_000;

  let normalizedVehicleStatus: string | null = apiVehicleStatus;
  if (cachedEntry && (cachedEntry.source === 'signalr' || isFreshLocalCooldown)) {
    if (!apiVehicleStatus || nowMs - cachedEntry.receivedAt < 5000 || cachedEntry.status === apiVehicleStatus) {
      normalizedVehicleStatus = cachedEntry.status;
    }
  }

  // Tính thời điểm hết hồi sức (coolDownUntilMs) & tổng thời lượng
  let coolDownUntilMs: number | null = null;
  let totalSeconds = DEFAULT_VEHICLE_RECOVERY_SECONDS;

  const exactRescueUnitUntil = rescueUnit?.coolDownUntil ? Date.parse(rescueUnit.coolDownUntil) : NaN;

  if (hasActiveOrDispatchedMission) {
    coolDownUntilMs = null;
  } else if (
    normalizedVehicleStatus &&
    normalizedVehicleStatus !== 'CoolDown' &&
    !isFreshLocalCooldown
  ) {
    // Xe đang Available / Maintenance / OutOfService -> không hồi sức
    coolDownUntilMs = null;
  } else if (Number.isFinite(exactRescueUnitUntil)) {
    coolDownUntilMs = exactRescueUnitUntil;
  } else if (cachedEntry?.status === 'CoolDown' && cachedEntry.untilMs) {
    coolDownUntilMs = cachedEntry.untilMs;
    totalSeconds = cachedEntry.totalSeconds;
  } else if (latestCompletedAtMs) {
    coolDownUntilMs = latestCompletedAtMs + DEFAULT_VEHICLE_RECOVERY_MS;
  } else if (normalizedVehicleStatus === 'CoolDown') {
    const unitSince = rescueUnit?.updatedAt || rescueUnit?.lastLocationUpdateAt;
    const parsedSince = unitSince ? Date.parse(unitSince) : NaN;
    if (Number.isFinite(parsedSince)) {
      coolDownUntilMs = parsedSince + DEFAULT_VEHICLE_RECOVERY_MS;
    }
  }

  // Nếu vừa nhận từ SignalR / hoặc có mốc bắt đầu & kết thúc rõ ràng -> tính tổng giây chuẩn xác
  if (coolDownUntilMs && latestCompletedAtMs && coolDownUntilMs > latestCompletedAtMs) {
    const diffSec = Math.round((coolDownUntilMs - latestCompletedAtMs) / 1000);
    if (diffSec >= 30 && diffSec <= 3600) {
      totalSeconds = diffSec;
    }
  }

  const remainingSeconds = coolDownUntilMs
    ? Math.max(0, Math.ceil((coolDownUntilMs - nowMs) / 1000))
    : 0;

  const isCoolingDown =
    !hasActiveOrDispatchedMission &&
    (normalizedVehicleStatus === 'CoolDown' ||
      (remainingSeconds > 0 && normalizedVehicleStatus == null) ||
      (isFreshLocalCooldown && remainingSeconds > 0));

  useEffect(() => {
    if (!isCoolingDown) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [isCoolingDown, coolDownUntilMs]);

  const safeTotal = Math.max(1, totalSeconds);
  const progress = isCoolingDown
    ? coolDownUntilMs
      ? Math.max(0, Math.min(1, (safeTotal - remainingSeconds) / safeTotal))
      : 0.9
    : 0;

  return {
    isCoolingDown,
    remainingSeconds,
    totalSeconds: safeTotal,
    coolDownUntilMs,
    progress,
    formattedTimer: formatCooldownTimer(remainingSeconds),
    normalizedVehicleStatus,
  };
}
