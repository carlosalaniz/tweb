import {createMemo, createRoot, Accessor, onCleanup} from 'solid-js';

type CacheEntry = {
  count: number,
  factory: () => any,
  value: any,
  dispose: () => void
};

const cache = new Map<string, CacheEntry>();

/**
 * `cacheKey` is global to the app, so spell it out — never build it from a function's `.name`: the
 * minifier names functions per chunk, and two that land in different chunks can come out the same.
 */
export default function useDynamicCachedValue<T>(cacheKey: Accessor<string>, factory: () => T): Accessor<T> {
  return createMemo(() => {
    const currentKey = cacheKey();
    let entry = cache.get(currentKey);

    if(!entry) {
      let failed = false;
      let entryDispose!: () => void;
      const value = createRoot((dispose) => {
        entryDispose = dispose;
        try {
          return factory();
        } catch(err) {
          // whatever the factory had set up before it threw (listeners, timers) goes with it
          failed = true;
          dispose();
          throw err;
        }
      });

      // Inside a running update the throw carries on up; outside one `createRoot` reports it and
      // returns undefined instead. Caching that would hand the failure to every later caller for
      // the rest of the session, so let the next one build afresh.
      if(failed) {
        return value;
      }

      entry = {count: 0, factory, value, dispose: entryDispose};
      cache.set(currentKey, entry);
    }

    const activeEntry = entry;
    ++activeEntry.count;

    onCleanup(() => {
      if(!--activeEntry.count) {
        activeEntry.dispose();
        cache.delete(currentKey);
      }
    });

    return activeEntry.value;
  });
}
