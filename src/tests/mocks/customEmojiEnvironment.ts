import {vi} from 'vitest';

vi.mock('@environment/webAssemblyBaselineSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: new Proxy({getCacheContext: () => ({})} as Record<PropertyKey, any>, {
    get: (target, key) => target[key] ?? ((): undefined => undefined)
  })
}));
