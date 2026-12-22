import {warmEmojiPicker} from '@components/emoticonsDropdown/tabs/emoji';
import {IS_APPLE, IS_CHROMIUM, IS_MOBILE} from '@environment/userAgent';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange, requestAppWindowFrame, setAppWindowTimeout} from '@helpers/appWindow';
import {getElectronHelpers} from '@helpers/electronHelpers';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import clamp from '@helpers/number/clamp';
import whenIdle from '@helpers/schedulers/whenIdle';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import lottieLoader from '@lib/lottie/lottieLoader';
import type {GpuShaderWarmer} from '@lib/warmGpuShaders';

const QUIET_MS = 300;
const GPU_START_QUIET_MS = 2500;
const GPU_INPUT_QUIET_MS = 1500;
const MOVE_THROTTLE_MS = 150;
const COLD_STAGE_THRESHOLD_MS = 50;

export default function warmFirstInteractions() {
  if(!IS_CHROMIUM || IS_MOBILE || !liteMode.isAvailable('motion') || !getAppWindow().requestIdleCallback) return;
  const canLoad = () => navigator.onLine && !(navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData;
  const loads = [
    () => lottieLoader.warmFirstFrame(),
    () => import('@components/sidebarRight/tabs/sharedMedia'),
    () => import('@components/sidebarLeft/tabs/settings')
  ];
  const emojis = warmEmojiPicker();
  let emojisDone = false;
  // On macOS Chrome, Skia Graphite compiles Dawn/Metal pipelines synchronously on first draw.
  // Electron runs warmAllGpuShaders() ahead of the main window in one GPU process (LaunchAgent or pre-show).
  const useInProcessGpu = IS_APPLE && !getElectronHelpers()?.externalGpuWarmup;
  let gpu: GpuShaderWarmer | undefined;
  let gpuLoading = false;
  let gpuReadyAt = performance.now() + GPU_START_QUIET_MS;
  let cancel = noop;
  let quietAt: number;
  let lastMoveAt = 0;
  let finished = false;
  const deferGpu = (now: number) => {
    const nextGpu = now + GPU_INPUT_QUIET_MS;
    if(nextGpu > gpuReadyAt) gpuReadyAt = nextGpu;
    if(gpu?.running) resume(GPU_INPUT_QUIET_MS);
  };
  const onInput = () => {
    const now = performance.now();
    // Keep the original 300 ms quiet period for non-GPU preparations on every platform;
    // only GPU shader warming gets the longer post-input deferral.
    quietAt = Math.max(quietAt, now + QUIET_MS);
    if(useInProcessGpu) deferGpu(now);
  };
  const onPointerMove = () => {
    if(!useInProcessGpu) return;
    const now = performance.now();
    if(now - lastMoveAt < MOVE_THROTTLE_MS) return;
    lastMoveAt = now;
    deferGpu(now);
  };
  const resume = (delay = QUIET_MS) => {
    if(finished) return;
    cancel();
    gpu?.abort();
    quietAt = performance.now() + delay;
    if(!getAppWindow().document.hidden) cancel = setAppWindowTimeout(schedule, delay);
  };
  const off = [
    onAppWindowChange(() => resume()),
    bindActiveWindowListener(win => win.document, 'visibilitychange', () => resume()),
    ...(['pointerdown', 'keydown', 'wheel', 'scroll'] as const).map(type =>
      bindActiveWindowListener(win => win, type, onInput, {capture: true, passive: true})),
    ...(useInProcessGpu ? [
      bindActiveWindowListener(win => win, 'pointermove', onPointerMove, {capture: true, passive: true})
    ] : [])
  ];

  function schedule() {
    if(finished) return;
    cancel();
    cancel = whenIdle(run, {win: getAppWindow()});
  }

  function run(deadline?: IdleDeadline) {
    if(finished || getAppWindow().document.hidden || gpu?.running || gpuLoading) return;
    if(!deadline || !liteMode.isAvailable('motion')) return finish();
    const now = performance.now();
    if(now < quietAt || !getHeavyAnimationPromise().isFulfilled) return resume(Math.max(QUIET_MS, quietAt - now));
    if(deadline.timeRemaining() <= 1) return schedule();

    const load = loads.shift();
    if(load && canLoad()) {
      load().catch(noop);
      return schedule();
    }
    if(!emojisDone) {
      const end = performance.now() + 3;
      while(deadline.timeRemaining() > 1 && performance.now() < end) {
        if(emojis.next().done) {
          emojisDone = true;
          break;
        }
      }
      if(!emojisDone) return schedule();
    }
    if(useInProcessGpu) {
      if(!gpu && !canLoad()) return finish();
      const waitGpu = gpuReadyAt - performance.now();
      if(waitGpu > 0) return resume(waitGpu);
      if(!gpu) {
        gpuLoading = true;
        import('@lib/warmGpuShaders').then(({createGpuShaderWarmer}) => {
          gpuLoading = false;
          if(finished) return;
          gpu = createGpuShaderWarmer({getWindow: getAppWindow, requestFrame: requestAppWindowFrame});
          schedule();
        }, () => {
          gpuLoading = false;
          finish();
        });
        return;
      }
      const warmer = gpu;
      if(!warmer.done) {
        warmer.step((stallMs) => {
          if(finished || warmer.done) return finish();
          // Cold Metal compilation stalls a frame beyond the idle budget; yield a breather between chunks.
          if(stallMs >= COLD_STAGE_THRESHOLD_MS) {
            const breather = clamp(Math.round(stallMs * 2), 300, 800);
            gpuReadyAt = Math.max(gpuReadyAt, performance.now() + breather);
            resume(breather);
          } else {
            schedule();
          }
        });
        return;
      }
    }
    finish();
  }

  function finish() {
    finished = true;
    cancel();
    cancel = noop;
    gpu?.abort();
    off.forEach(remove => remove());
  }
  resume();
}
