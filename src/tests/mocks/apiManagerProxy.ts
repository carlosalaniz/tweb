import {vi} from 'vitest';

export function createApiManagerProxyMock<T extends Record<string, any> = Record<string, any>>(overrides: T = {} as T) {
  const target: Record<string, any> = {
    getState: vi.fn(async() => ({})),
    getAppConfig: vi.fn(async() => ({})),
    getCacheContext: vi.fn(() => ({url: '', type: undefined})),
    invokeCrypto: vi.fn(),
    ...overrides
  };
  return new Proxy(target, {
    get(obj, prop: string) {
      if(prop in obj) return obj[prop];
      if(prop === '__esModule' || prop === 'then') return undefined;
      return vi.fn();
    }
  }) as T & Record<string, any>;
}
