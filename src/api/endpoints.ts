/**
 * API Endpoints mapping (Matching EmergencyDispatch.API controllers)
 */
export const Endpoints = {
  AUTH: {
    REGISTER: '/auth/register',
    VERIFY_EMAIL: '/auth/verify-email',
    RESEND_VERIFICATION: '/auth/resend-verification',
    LOGIN: '/auth/login',
    GOOGLE: '/auth/google',
    REFRESH: '/auth/refresh',
    LOGOUT: '/auth/logout',
    FORGOT_PASSWORD: '/auth/forgot-password',
    RESET_PASSWORD: '/auth/reset-password',
    CHANGE_PASSWORD: '/auth/change-password',
  },
  USER: {
    PROFILE: '/users/me',
    UPDATE_PROFILE: '/users/me',
    FCM_TOKEN: '/users/fcm-token',
    MY_TEAM: '/users/my-team',
  },
  DISPATCH: {
    MY_ASSIGNMENTS: '/dispatch/my-assignments',
    FIELD_REPORT: '/dispatch/field-report',
    ASSIGNMENT_BY_ID: (id: string) => `/dispatch/assignments/${id}`,
    ASSIGNMENT_STATUS: (id: string) => `/dispatch/assignments/${id}/status`,
    ASSIGNMENT_ROUTE: (id: string) => `/dispatch/assignments/${id}/route`,
    ASSIGNMENT_REJECT: (id: string) => `/dispatch/assignments/${id}/reject`,
    ASSIGNMENT_RESOLVE: (id: string) => `/dispatch/assignments/${id}/resolve`,
    TRACKING: (incidentId: string) => `/dispatch/tracking/incident/${incidentId}`,
    ASSIGNMENTS_BY_INCIDENT: (incidentId: string) => `/dispatch/assignments/incident/${incidentId}`,
  },
  RESCUE_UNITS: {
    BASE: '/rescue-units',
    BY_ID: (id: string) => `/rescue-units/${id}`,
    BY_STATION: (stationId: string) => `/rescue-units/station/${stationId}`,
    UPDATE_LOCATION: (id: string) => `/rescue-units/${id}/location`,
    UPDATE_STATUS: (id: string) => `/rescue-units/${id}/status`,
  },
  NOTIFICATIONS: {
    BASE: '/notifications',
    UNREAD_COUNT: '/notifications/unread-count',
    READ: (id: string) => `/notifications/${id}/read`,
    READ_ALL: '/notifications/read-all',
  },
  TRAFFIC: {
    REPORT: '/traffic/report',
    ACTIVE: '/traffic/active',
    AVOID_POINTS: '/traffic/avoid-points',
    RESOLVE: (id: string) => `/traffic/${id}/resolve`,
  },
  INCIDENTS: {
    BASE: '/incidents',
    BY_ID: (id: string) => `/incidents/${id}`,
    QUEUE: '/incidents/queue',
    VERIFY: (id: string) => `/incidents/${id}/verify`,
    CANCEL: (id: string) => `/incidents/${id}/cancel`,
    MY_REPORTS: '/incidents/my-reports',
    REVEAL_PHONE: (id: string) => `/incidents/${id}/reveal-phone`,
    UNLINK: (id: string) => `/incidents/${id}/unlink`,
    SUPPLEMENTS: (id: string) => `/incidents/${id}/supplements`,
    AUDIO_PLAYBACK: (incidentId: string, mediaId: string) => `/incidents/${incidentId}/audio/${mediaId}/playback-url`,
    SUPPLEMENT_AUDIO_PLAYBACK: (incidentId: string, supplementId: string, mediaId: string) =>
      `/incidents/${incidentId}/supplements/${supplementId}/audio/${mediaId}/playback-url`,
  },
  MEDIA: {
    UPLOAD: '/media/upload',
    UPLOAD_SIGNATURE: '/media/upload-signature',
    AUDIO_PREVIEW: '/media/audio/preview-url',
  },
  STATIONS: {
    BASE: '/stations',
    BY_ID: (id: string) => `/stations/${id}`,
    STAFF: (id: string) => `/stations/${id}/staff`,
    TEAMS: (id: string) => `/stations/${id}/teams`,
  },
  AI: {
    ANALYZE: '/ai/analyze',
  },
  FIELD_REQUESTS: {
    CREATE: (assignmentId: string) => `/dispatch/assignments/${assignmentId}/requests`,
    BY_INCIDENT: (incidentId: string) => `/incidents/${incidentId}/field-requests`,
    CANCEL: (id: string) => `/field-requests/${id}/cancel`,
  },
  EQUIPMENT: {
    BASE: '/equipment',
    STATUS: (id: string) => `/equipment/${id}/status`,
  },
  SETTINGS: {
    SERVICE_AREA: '/settings/service-area',
    CITIZEN_INCIDENT_ALERTS: '/settings/citizen-incident-alerts',
  },
  CITIZEN_MAP: {
    INCIDENTS: '/citizen-map/incidents',
    BY_ALERT: (publicAlertId: string) => `/citizen-map/incidents/by-alert/${publicAlertId}`,
  },
  CITIZEN_INCIDENT_ALERTS: {
    BASE: '/citizen-incident-alerts',
    BY_ID: (id: string) => `/citizen-incident-alerts/${id}`,
  },
} as const;
