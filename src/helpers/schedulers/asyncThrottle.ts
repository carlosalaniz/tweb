export default function asyncThrottle<Callback extends(...args: any[]) => Promise<void>>(
  callback: Callback,
  timeoutMs: number
) {
  type Args = Parameters<Callback>;

  let lastArgs: Args | undefined;
  let timeoutId: number | undefined;
  let wasCalledWhileRunning = false;

  function runAfterTimeout() {
    timeoutId = self.setTimeout(() => {
      wasCalledWhileRunning = false;
      const args = lastArgs;
      if(!args) {
        timeoutId = undefined;
        return;
      }

      // * a run that failed lets the next ones go as well, or nothing would run again; its failure is not caught here
      callback(...args)?.finally(() => {
        timeoutId = undefined;
        if(wasCalledWhileRunning) runAfterTimeout();
      });
    }, timeoutMs);
  }

  const result = (...args: Args) => {
    lastArgs = args;
    wasCalledWhileRunning = true;

    if(timeoutId) return;

    runAfterTimeout();
  };

  result.clear = () => {
    self.clearTimeout(timeoutId);
    lastArgs = undefined;
    timeoutId = undefined;
    wasCalledWhileRunning = false;
  };

  return result;
}
