import {vi} from 'vitest';

/** Lightweight toast stub without `importOriginal` (avoids pulling in the real toast module graph). */
export function createToastMock() {
  return {
    toast: vi.fn(),
    toastNew: vi.fn(),
    hideToast: vi.fn()
  };
}
