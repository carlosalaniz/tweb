export type TimerOriginals = {
  setTimeout: typeof setTimeout,
  clearTimeout: typeof clearTimeout,
  setInterval: typeof setInterval,
  clearInterval: typeof clearInterval
};

export function createTimerTracker(target: any, orig: TimerOriginals) {
  const timeouts = new Set<any>();
  const intervals = new Set<any>();

  const install = () => {
    target.setTimeout = ((fn: any, delay?: number, ...args: any[]) => {
      const id = orig.setTimeout((...a: any[]) => {
        timeouts.delete(id);
        return typeof fn === 'function' ? fn(...a) : undefined;
      }, delay, ...args);
      timeouts.add(id);
      return id;
    }) as any;
    target.clearTimeout = ((id: any) => {
      timeouts.delete(id);
      return orig.clearTimeout(id);
    }) as any;
    target.setInterval = ((fn: any, delay?: number, ...args: any[]) => {
      const id = orig.setInterval(fn, delay, ...args);
      intervals.add(id);
      return id;
    }) as any;
    target.clearInterval = ((id: any) => {
      intervals.delete(id);
      return orig.clearInterval(id);
    }) as any;
  };

  const clear = () => {
    for(const id of timeouts) orig.clearTimeout(id);
    timeouts.clear();
    for(const id of intervals) orig.clearInterval(id);
    intervals.clear();
  };

  const restore = () => {
    clear();
    target.setTimeout = orig.setTimeout;
    target.clearTimeout = orig.clearTimeout;
    target.setInterval = orig.setInterval;
    target.clearInterval = orig.clearInterval;
  };

  return {install, clear, restore};
}
