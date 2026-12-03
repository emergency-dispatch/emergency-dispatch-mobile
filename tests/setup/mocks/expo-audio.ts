import { vi } from 'vitest';

export const RecordingPresets = { HIGH_QUALITY: {} };
export const requestRecordingPermissionsAsync = vi.fn(async () => ({ granted: true }));
export const setAudioModeAsync = vi.fn(async () => {});
export const useAudioRecorder = vi.fn(() => ({
  prepareToRecordAsync: vi.fn(),
  record: vi.fn(),
  stop: vi.fn(),
  uri: null,
  currentTime: 0,
}));
export const useAudioRecorderState = vi.fn(() => ({ isRecording: false, durationMillis: 0 }));
