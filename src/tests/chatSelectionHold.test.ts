// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatSelectionUi';
vi.mock('@components/popups/deleteMessages', () => ({default: class PopupDeleteMessages {}}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/clickEvent', () => ({attachClickEvent: vi.fn()}));
vi.mock('@components/popups', () => ({default: class PopupElement {}}));
vi.mock('@components/chat/controlPlate', () => ({default: () => document.createElement('div')}));

import ListenerSetter from '@helpers/listenerSetter';
import '@helpers/peerIdPolyfill';
import {AppSelection} from '@components/chat/selection';

const pointerEnd = (type: 'pointerup' | 'pointercancel', pointerType: string) =>
  Object.assign(new Event(type, {bubbles: true, cancelable: true}), {pointerType});

describe('a hold that starts a selection', () => {
  let root: HTMLElement, target: HTMLElement, release: () => void;

  beforeEach(() => {
    root = document.createElement('div');
    target = document.createElement('div');
    root.append(target);
    document.body.append(root);
    const selection = new AppSelection({
      managers: {} as any,
      getElementFromTarget: () => undefined as unknown as HTMLElement,
      targetLookupClassName: 'bubble',
      lookupBetweenParentClassName: 'bubbles-inner',
      lookupBetweenElementsQuery: '.bubble'
    });
    selection.attachListeners(root, new ListenerSetter());
    release = selection.holdOn(target)!;
    expect(release).toBeTypeOf('function');
    expect(document.body.classList.contains('no-select')).toBe(true);
  });

  afterEach(() => {
    document.body.replaceChildren();
    document.body.className = '';
  });

  it('lets the page\'s text be selected again as a pen is let go, wherever', () => {
    document.body.dispatchEvent(pointerEnd('pointerup', 'pen'));
    expect(document.body.classList.contains('no-select')).toBe(false);
  });

  it('does so as a pen\'s or a mouse\'s press is taken away', () => {
    target.dispatchEvent(pointerEnd('pointercancel', 'mouse'));
    expect(document.body.classList.contains('no-select')).toBe(false);
  });

  it('waits for a finger\'s touchend, which it cancels', () => {
    target.dispatchEvent(pointerEnd('pointerup', 'touch'));
    expect(document.body.classList.contains('no-select')).toBe(true);

    const touchEnd = new Event('touchend', {bubbles: true, cancelable: true});
    target.dispatchEvent(touchEnd);
    expect(touchEnd.defaultPrevented).toBe(true);
    expect(document.body.classList.contains('no-select')).toBe(false);

    const next = new Event('touchend', {bubbles: true, cancelable: true});
    target.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });

  it('ends where the press is let go out of the document\'s sight (a widget\'s frame), and only once', () => {
    release();
    expect(document.body.classList.contains('no-select')).toBe(false);
    const touchEnd = new Event('touchend', {bubbles: true, cancelable: true});
    target.dispatchEvent(touchEnd);
    expect(touchEnd.defaultPrevented).toBe(false);
    release();
    expect(document.body.classList.contains('no-select')).toBe(false);
  });

  it('ends with a touch the browser takes away', () => {
    target.dispatchEvent(new Event('touchcancel', {bubbles: true}));
    expect(document.body.classList.contains('no-select')).toBe(false);
  });
});
