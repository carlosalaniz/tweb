export default function insertInDescendSortedArray<T extends {[smth in K]?: number}, K extends keyof T>(array: Array<T>, element: T, getProperty: K, pos?: number, cmp?: (val1: number, val2: number) => number): number;
export default function insertInDescendSortedArray<T>(array: Array<T>, element: T, getProperty?: (element: T) => number, pos?: number, cmp?: (val1: number, val2: number) => number): number;
export default function insertInDescendSortedArray<T extends {[smth in K]?: number}, K extends keyof T>(array: Array<T>, element: T, getProperty?: K | ((element: T) => number), pos?: number, cmp?: (val1: number, val2: number) => number): number {
  let getter: (element: T) => number;
  if(!getProperty) {
    getter = (element) => element as unknown as number;
  } else if(typeof(getProperty) !== 'function') {
    const property = getProperty;
    getter = (element) => {
      const value: number | undefined = element[property];
      return value!;
    };
  } else {
    getter = getProperty;
  }

  cmp ||= (val1, val2) => val1 - val2;

  const sortProperty = getter(element);

  pos ??= array.indexOf(element);
  if(pos !== -1) {
    const prev = array[pos - 1];
    const next = array[pos + 1];
    if((!prev || cmp(getter(prev), sortProperty) >= 0) && (!next || cmp(getter(next), sortProperty) <= 0)) {
      return pos;
    }

    array.splice(pos, 1);
  }

  const len = array.length;
  if(!len || cmp(sortProperty, getter(array[len - 1])) <= 0) {
    return array.push(element) - 1;
  } else if(cmp(sortProperty, getter(array[0])) >= 0) {
    array.unshift(element);
    return 0;
  } else {
    for(let i = 0; i < len; i++) {
      if(cmp(sortProperty, getter(array[i])) > 0) {
        array.splice(i, 0, element);
        return i;
      }
    }
  }

  console.error('wtf', array, element);
  return array.indexOf(element);
}
