import {vi} from 'vitest';
import '@/tests/mocks/customEmojiEnvironment';
import EventListenerBase from '@helpers/eventListenerBase';
import type {EmojiCompositorEvents, EmojiCompositorMethods} from '@lib/customEmoji/compositorMessagePort';

export const invokeCompositorVoid = vi.fn();
export const compositor = new EventListenerBase<EmojiCompositorEvents & EmojiCompositorMethods>();

vi.mock('@lib/customEmoji/compositorChannels', () => ({ensureCompositor: vi.fn()}));
vi.mock('@lib/customEmoji/compositorMessagePort', () => ({
  default: Object.assign(compositor, {
    invokeCompositorVoid,
    invokeVoid: compositor.dispatchEvent.bind(compositor)
  })
}));
