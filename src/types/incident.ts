/**
 * Incident Enums & DTOs matching EmergencyDispatch.API
 */

export enum IncidentStatus {
  Pending = 'Pending',
  AiProcessing = 'AiProcessing',
  AiProcessed = 'AiProcessed',
  Verified = 'Verified',
  Dispatched = 'Dispatched',
  InProgress = 'InProgress',
  Completed = 'Completed',
  Cancelled = 'Cancelled',
  Escalated = 'Escalated',
  Linked = 'Linked',
}

export enum SeverityLevel {
  Unclassified = 'Unclassified',
  Level1 = 'Level1',
  Level2 = 'Level2',
  Level3 = 'Level3',
}

export interface IncidentMediaDto {
  id: string;
  mediaUrl: string;
  mediaType: 'Photo' | 'Video' | 'Audio' | string;
  fileSizeBytes?: number;
  mimeType?: string;
  publicId?: string | null;
  durationSeconds?: number | null;
  transcript?: string | null;
  transcriptionStatus?: string | null;
}

export interface AudioAttachmentInputDto {
  uploadToken: string;
}

export type AiIncidentTypeKey = 'fire' | 'accident' | 'none';

export type IncidentTypeProbabilities = Record<AiIncidentTypeKey, number>;

export interface AiModelProbabilityDto {
  model: string;
  probabilitySource: string;
  allProbabilities: Record<string, number> | null;
  incidentTypeProbabilities: IncidentTypeProbabilities | null;
}

export interface AiClassificationResultDto {
  hazardTags: string[];
  severityScore: number;
  summary: string;
  confidenceScore: number;
  modelName: string;
  isSuccess: boolean;
  processingDurationMs: number;
  eventType?: string | null;
  incidentType?: string | null;
  modelProbabilities?: AiModelProbabilityDto[] | null;
}

export interface CreateIncidentDto {
  title?: string;
  description: string;
  latitude: number;
  longitude: number;
  locationAddress: string;
  reporterName?: string;
  reporterPhone?: string;
  mediaUrls?: string[];
  audioAttachments?: AudioAttachmentInputDto[];
  reportedEventType?: 'FireExplosion' | 'TrafficAccident';
  idempotencyKey?: string;
}

export interface LinkedToIncidentDto {
  incidentId: string;
  code?: string;
  title: string;
  locationAddress: string;
  eventType?: string;
  status?: IncidentStatus | string;
  distanceMeters: number;
  assignedUnitPlates: string[];
}

export interface IncidentSupplementDto {
  id: string;
  incidentId: string;
  targetIncidentId: string;
  note: string;
  mediaUrls: string[];
  audioAttachments?: IncidentMediaDto[];
  reporterName?: string | null;
  createdAt: string;
}

export interface IncidentResponseDto {
  id: string;
  code?: string;
  title: string;
  description: string;
  latitude: number;
  longitude: number;
  locationAddress: string;
  status: IncidentStatus;
  severity: SeverityLevel;
  source?: 'CitizenApp' | 'PhoneCall' | 'Radio' | 'Cctv' | 'FieldObservation' | 'RescueTeam' | 'Other' | string;
  isFieldReportedByTeam?: boolean;
  eventType?: string | null;
  reportedByUserId?: string | null;
  reporterName?: string | null;
  reporterPhone?: string | null;
  verifiedByUserId?: string | null;
  verifiedByUserName?: string | null;
  verifiedAt?: string | null;
  operatorNotes?: string | null;
  createdAt: string;
  updatedAt?: string | null;
  mediaItems: IncidentMediaDto[];
  mediaUrls?: string[];
  aiClassification?: AiClassificationResultDto | null;
  reportedEventType?: string | null;
  linkedReportCount?: number;
  linkedToIncidentId?: string | null;
  linkedTo?: LinkedToIncidentDto | null;
  cancellationReason?: string | null;
  guestCancellationToken?: string | null;
  viewedAsDuplicateReporter?: boolean;
  dispatchedUnits?: MyReportUnitDto[];
}

export interface PaginatedResultDto<T> {
  items: T[];
  totalCount: number;
  pageIndex: number;
  pageSize: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

export interface MyReportUnitDto {
  plateNumber: string;
  unitType: string;
  stationName?: string;
  status: string;
}

export interface MyReportDto {
  id: string;
  code?: string;
  title: string;
  description: string;
  locationAddress: string;
  latitude?: number;
  longitude?: number;
  status: IncidentStatus;
  severity: SeverityLevel;
  resolutionSummary?: string | null;
  cancellationReason?: string | null;
  linkedToIncidentId?: string | null;
  linkedToIncidentCode?: string | null;
  linkedToIncidentTitle?: string | null;
  linkedToIncidentAddress?: string | null;
  linkedToIncidentStatus?: IncidentStatus | null;
  reportedEventType?: string | null;
  mediaUrls: string[];
  mediaItems?: IncidentMediaDto[];
  reportedAt: string;
  verifiedAt?: string | null;
  dispatchedAt?: string | null;
  onSceneAt?: string | null;
  completedAt?: string | null;
  dispatchedUnits?: MyReportUnitDto[];
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

export interface TrackedUnitDto {
  assignmentId: string;
  rescueUnitId: string;
  plateNumber?: string;
  unitTypeName?: string;
  stationName?: string;
  stationPhoneNumber?: string;
  vehicleLat: number;
  vehicleLng: number;
  lastLocationUpdateAt?: string;
  routeTrajectory: RoutePoint[];
  isApproximateRoute?: boolean;
  distanceKm: number;
  estimatedArrivalMinutes: number;
  dispatchStatus: string;
  dispatchedAt?: string;
  acceptedAt?: string;
  enRouteAt?: string;
  arrivedAt?: string;
  completedAt?: string;
  notes?: string;
}

export interface CitizenTracking {
  incidentId: string;
  incidentCode?: string;
  incidentTitle: string;
  incidentAddress: string;
  incidentLat: number;
  incidentLng: number;
  incidentStatus: string;
  incidentSeverity: 'Unclassified' | 'Level1' | 'Level2' | 'Level3';
  rescueUnitId?: string;
  plateNumber?: string;
  unitTypeName?: string;
  stationName?: string;
  stationPhoneNumber?: string;
  vehicleLat?: number;
  vehicleLng?: number;
  lastLocationUpdateAt?: string;
  routeTrajectory: RoutePoint[];
  isApproximateRoute?: boolean;
  distanceKm: number;
  estimatedArrivalMinutes: number;
  dispatchStatus: 'PendingDispatch' | 'Dispatched' | 'Accepted' | 'EnRoute' | 'OnScene' | 'Completed' | 'Cancelled';
  dispatchedAt?: string;
  acceptedAt?: string;
  arrivedAt?: string;
  completedAt?: string;
  notes?: string;
  units?: TrackedUnitDto[];
}

export interface RescueUnitDto {
  id: string;
  plateNumber: string;
  unitType: string;
  unitTypeName?: string;
  status: 'Available' | 'Dispatched' | 'OnScene' | 'Returning' | 'CoolDown' | 'Maintenance' | 'OutOfService' | string;
  statusName?: string;
  currentLat: number;
  currentLng: number;
  lastLocationUpdateAt?: string;
  stationId: string;
  stationName: string;
}

export interface StationDto {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  phoneNumber?: string;
  isActive: boolean;
  coverageRadiusKm?: number;
  activeUnitsCount?: number;
  totalUnitsCount?: number;
  staffCount?: number;
}

export interface CitizenMapIncidentDto {
  id: string;
  latitude: number;
  longitude: number;
  area: string;
  message: string;
  eventType: string;
  severity: string;
  status: string;
  reportedAt: string;
  updatedAt?: string | null;
}

export interface CitizenIncidentAlertDto {
  id: string;
  area: string;
  message: string;
  createdAt: string;
}
