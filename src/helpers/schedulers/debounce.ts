import ctx from '@environment/ctx';
import {AnyFunction} from '@types';
import noop from '@helpers/noop';

export type DebounceReturnType<F extends AnyFunction> = {
  (...args: Parameters<F>): Promise<Awaited<ReturnType<F>>>;
  clearTimeout(): void;
  isDebounced(): boolean;
};

// For scroll maintenance, where every frame moves the deadline and no caller awaits a result.
export function afterQuietPeriod(fn: VoidFunction, ms: number) {
  let timer: number | undefined, deadline: number;
  const check = () => {
    const remaining = deadline - performance.now();
    if(remaining > 0) {
      timer = ctx.setTimeout(check, Math.min(ms, Math.ceil(remaining)));
      return;
    }

    timer = undefined;
    fn();
  };
  const schedule = (extraMs = 0) => {
    deadline = performance.now() + ms + extraMs;
    // A scroll event can supersede an animated jump before its extra time has elapsed.
    timer ??= ctx.setTimeout(check, ms);
  };
  schedule.clearTimeout = () => {
    if(timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return schedule;
}

export default function debounce<F extends AnyFunction>(
  fn: F,
  ms: number,
  shouldRunFirst = true,
  shouldRunLast = true
): DebounceReturnType<F> {
  let waitingTimeout: number | undefined;
  let waitingPromise: Promise<Awaited<ReturnType<F>>> | undefined,
    resolve: ((result: any) => void) | undefined,
    reject: ((reason?: any) => void) | undefined;
  let hadNewCall = false;

  const invoke = (args: Parameters<F>) => {
    const _resolve = resolve, _reject = reject;
    try {
      const result = fn.apply(null, args);
      _resolve?.(result);
    } catch(err) {
      console.error('debounce error', err);
      _reject?.(err);
    }
  };

  const debounce = (...args: Parameters<F>) => {
    if(!waitingPromise) waitingPromise = new Promise((_resolve, _reject) => (resolve = _resolve, reject = _reject));

    if(waitingTimeout) {
      clearTimeout(waitingTimeout);
      hadNewCall = true;
      reject?.();
      waitingPromise = new Promise((_resolve, _reject) => (resolve = _resolve, reject = _reject));
    } else if(shouldRunFirst) {
      invoke(args);
      hadNewCall = false;
    }

    const _waitingTimeout = ctx.setTimeout(() => {
      if(shouldRunLast && (!shouldRunFirst || hadNewCall)) {
        invoke(args);
      }

      if(waitingTimeout === _waitingTimeout) {
        waitingTimeout = waitingPromise = resolve = reject = undefined;
        hadNewCall = false;
      }
    }, ms);

    waitingTimeout = _waitingTimeout;
    waitingPromise.catch(noop);
    return waitingPromise;
  };

  debounce.clearTimeout = () => {
    if(waitingTimeout) {
      ctx.clearTimeout(waitingTimeout);
      reject?.();
      waitingTimeout = waitingPromise = resolve = reject = undefined;
      hadNewCall = false;
    }
  };

  debounce.isDebounced = () => !!waitingTimeout;

  return debounce;
}
