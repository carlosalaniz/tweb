export const DOM_RESET_KEY = Symbol.for('tweb.vitest.resetReusableJsdom');

export function deleteExtraOwnKeys(obj: any, keepKey: (key: PropertyKey) => boolean) {
  for(const key of Reflect.ownKeys(obj)) {
    if(keepKey(key)) continue;
    const desc = Object.getOwnPropertyDescriptor(obj, key);
    if(desc?.configurable) {
      try {
        delete obj[key];
      } catch{}
    }
  }
}

export function snapshotDescriptors(target: any): Map<PropertyKey, PropertyDescriptor> {
  const descriptors = new Map<PropertyKey, PropertyDescriptor>();
  for(const key of Reflect.ownKeys(target)) {
    const desc = Object.getOwnPropertyDescriptor(target, key);
    if(desc) descriptors.set(key, desc);
  }
  return descriptors;
}

export function restoreDescriptors(
  target: any,
  descriptors: Map<PropertyKey, PropertyDescriptor>,
  skipKey?: (key: PropertyKey) => boolean
) {
  deleteExtraOwnKeys(target, (key) => descriptors.has(key) || !!skipKey?.(key));
  for(const [key, orig] of descriptors) {
    if(skipKey?.(key)) continue;
    const current = Object.getOwnPropertyDescriptor(target, key);
    if(
      !current ||
      current.value !== orig.value ||
      current.get !== orig.get ||
      current.set !== orig.set ||
      current.writable !== orig.writable ||
      current.enumerable !== orig.enumerable
    ) {
      if(!current || current.configurable) {
        try {
          Object.defineProperty(target, key, orig);
        } catch{}
      }
    }
  }
}
