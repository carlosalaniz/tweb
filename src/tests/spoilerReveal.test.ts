// @vitest-environment ./src/tests/domEnv.ts
import {beginReveal, restartReveal, textSpoilerDeadline} from '@components/messageSpoilerOverlay/reveal';

const SHOWN_FOR = 10e3;

function reveal(deadline?: number) {
  const element = document.createElement('div');
  const hide = vi.fn();
  beginReveal(element, 0, SHOWN_FOR, hide, deadline)();
  return {element, hide};
}

describe('A revealed text spoiler when the rest of its post is opened', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('stays open for the whole time again, in the text that replaces it too', () => {
    const {element, hide} = reveal();
    vi.advanceTimersByTime(SHOWN_FOR - 100);
    restartReveal(element);
    const next = reveal(textSpoilerDeadline(element));
    vi.advanceTimersByTime(SHOWN_FOR - 100);
    expect(hide).not.toHaveBeenCalled();
    expect(next.hide).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(hide).toHaveBeenCalledTimes(1);
    expect(next.hide).toHaveBeenCalledTimes(1);
  });

  it('is not opened again once it has hidden', () => {
    const {element, hide} = reveal();
    vi.advanceTimersByTime(SHOWN_FOR);
    restartReveal(element);
    expect(textSpoilerDeadline(element)).toBeUndefined();
    vi.advanceTimersByTime(SHOWN_FOR);
    expect(hide).toHaveBeenCalledTimes(1);
  });
});
