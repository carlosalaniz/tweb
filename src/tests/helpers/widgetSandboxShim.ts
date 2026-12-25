import {Validator} from 'widget-sandbox/host/validator';

export function skeletonValidator(policy: 'strict' | 'compat' = 'strict') {
  const validator = new Validator(() => {});
  validator.setPolicy(policy);
  validator.processOps([{op: 'el', id: 2, tag: 'html'}, {op: 'ins', parent: 1, id: 2, before: null}, {op: 'el', id: 3, tag: 'body'}, {op: 'ins', parent: 2, id: 3, before: null}]);
  return validator;
}

export const shimHost: {onHost: (kind: string, arg?: string) => unknown} = {onHost: () => undefined};

export async function loadShim() {
  const globals = globalThis as any;
  globals.__host ??= (kind: string, arg?: string) => shimHost.onHost(kind, arg);
  globals.__hostBinary ??= (): null => null;
  const [canvas, {document}, {setHooks, ensureCreated}, {getComputedStyle}, globalsModule, policy, host] = await Promise.all([
    import('widget-sandbox/sandbox/canvas'),
    import('widget-sandbox/sandbox/dom'),
    import('widget-sandbox/sandbox/capture'),
    import('widget-sandbox/sandbox/layout'),
    import('widget-sandbox/sandbox/globals'),
    import('widget-sandbox/shared/canvas-policy'),
    import('widget-sandbox/sandbox/host')
  ]);
  setHooks({elementCreated() {}, attributeChanged() {}, elementSynced() {}, flushExtra() {}});
  return {
    ...canvas, document, ensureCreated, getComputedStyle,
    matchMedia: globalsModule.matchMedia, mediaChanged: globalsModule.mediaChanged, nextTask: host.invalidateLayout, policy
  };
}
