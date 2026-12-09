import { newId } from '@omni/shared';

const DEVICE_ID_KEY = 'omni.deviceId.v1';

export function getDeviceId(): string {
  if (typeof window === 'undefined') {
    return 'web-ssr';
  }
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim().length > 0) {
      return existing;
    }
    const created = `web-${newId()}`;
    window.localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return `web-${newId()}`;
  }
}
