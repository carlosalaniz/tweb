import {warmEmojiPicker} from '@components/emoticonsDropdown/tabs/emoji';
import {IS_CHROMIUM, IS_MOBILE} from '@environment/userAgent';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange, setAppWindowTimeout} from '@helpers/appWindow';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import whenIdle from '@helpers/schedulers/whenIdle';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import lottieLoader from '@lib/lottie/lottieLoader';

const QUIET_MS = 300;

export default function warmFirstInteractions() {
  if(!IS_CHROMIUM || IS_MOBILE || !liteMode.isAvailable('motion') || !getAppWindow().requestIdleCallback) return;
  const loads = [
    () => lottieLoader.warmFirstFrame(),
    () => import('@components/sidebarRight/tabs/sharedMedia'),
    () => import('@components/sidebarLeft/tabs/settings')
  ];
  const emojis = warmEmojiPicker();
  let cancel = noop;
  let quietAt: number;
  const onInput = () => {
    quietAt = performance.now() + QUIET_MS;
  };
  const resume = () => {
    cancel();
    onInput();
    if(!getAppWindow().document.hidden) cancel = setAppWindowTimeout(schedule, QUIET_MS);
  };
  const off = [
    onAppWindowChange(resume),
    bindActiveWindowListener(win => win.document, 'visibilitychange', resume),
    ...(['pointerdown', 'keydown', 'wheel', 'scroll'] as const).map(type =>
      bindActiveWindowListener(win => win, type, onInput, {capture: true, passive: true}))
  ];

  function schedule() {
    cancel = whenIdle(run, {win: getAppWindow()});
  }

  function run(deadline?: IdleDeadline) {
    if(getAppWindow().document.hidden) return;
    if(!deadline || !liteMode.isAvailable('motion')) return finish();
    if(performance.now() < quietAt || !getHeavyAnimationPromise().isFulfilled) return resume();
    if(deadline.timeRemaining() <= 1) return schedule();

    const load = loads.shift();
    if(load && navigator.onLine && !(navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) {
      load().catch(noop);
      return schedule();
    }
    const end = performance.now() + 3;
    while(deadline.timeRemaining() > 1 && performance.now() < end) {
      if(emojis.next().done) return finish();
    }
    schedule();
  }

  function finish() {
    off.forEach(remove => remove());
  }
  resume();
}
