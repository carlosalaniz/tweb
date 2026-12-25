import {vi} from 'vitest';
import EventListenerBase from '@helpers/eventListenerBase';
import type {EmojiCompositorEvents, EmojiCompositorMethods} from '@lib/customEmoji/compositorMessagePort';

vi.mock('@environment/webAssemblyBaselineSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: new Proxy({getCacheContext: () => ({})} as Record<PropertyKey, any>, {
    get: (target, key) => target[key] ?? ((): undefined => undefined)
  })
}));

export const invokeCompositorVoid = vi.fn();
export const compositor = new EventListenerBase<EmojiCompositorEvents & EmojiCompositorMethods>();

vi.mock('@lib/customEmoji/compositorChannels', () => ({ensureCompositor: vi.fn()}));
vi.mock('@lib/customEmoji/compositorMessagePort', () => ({
  default: Object.assign(compositor, {
    invokeCompositorVoid,
    invokeVoid: compositor.dispatchEvent.bind(compositor)
  })
}));
