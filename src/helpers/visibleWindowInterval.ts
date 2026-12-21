import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';

/** Follow the visible app window only between start and stop. Report changes of owner after the initial start, including a stop. */
export default function createVisibleWindowInterval(
  tick: () => void,
  defaultDelay: number,
  onChange: (owner: Window | undefined, previous: Window | undefined) => void
) {
  let owner: Window | undefined, id: number | undefined;
  let delay = defaultDelay;
  let offVisibility: (() => void) | undefined, offWindow: (() => void) | undefined;

  const update = (initial = false) => {
    const win = getAppWindow();
    const next = offVisibility && win.document.visibilityState !== 'hidden' ? win : undefined;
    if(next === owner) return;
    const previous = owner;
    previous?.clearInterval(id);
    owner = next;
    if(owner) id = owner.setInterval(tick, delay);
    if(!initial) onChange(owner, previous);
  };

  return {
    get window() {
      return owner;
    },
    start(nextDelay = defaultDelay) {
      if(delay !== nextDelay) {
        delay = nextDelay;
        if(owner) {
          owner.clearInterval(id);
          id = owner.setInterval(tick, delay);
        }
      }
      if(offVisibility) return;
      offVisibility = bindActiveWindowListener((win) => win.document, 'visibilitychange', () => update());
      // The DOM moves into or out of Document PiP just after the app window changes, in the same task.
      offWindow = onAppWindowChange(() => queueMicrotask(update));
      update(true);
    },
    stop() {
      if(!offVisibility) return;
      offVisibility();
      offWindow?.();
      offVisibility = offWindow = undefined;
      update();
    }
  };
}
