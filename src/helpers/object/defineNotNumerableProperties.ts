export default function defineNotNumerableProperties<T extends any>(obj: T, names: (keyof T)[]) {
  const props = {writable: true, configurable: true};
  const out: Record<PropertyKey, PropertyDescriptor> = {};
  names.forEach((name) => {
    if(!Object.prototype.hasOwnProperty.call(obj, name)) {
      out[name] = props;
    }
  });
  Object.defineProperties(obj, out);
}
