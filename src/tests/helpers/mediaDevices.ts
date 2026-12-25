import {vi} from 'vitest';

/** `navigator.mediaDevices` that lists `devices` and takes listeners; the real navigator back with `vi.unstubAllGlobals()` */
export function stubMediaDevices(devices: Partial<MediaDeviceInfo>[] = []) {
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      addEventListener: vi.fn(),
      enumerateDevices: vi.fn().mockResolvedValue(devices),
      removeEventListener: vi.fn()
    }
  });
}
