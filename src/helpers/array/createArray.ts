export default function createArray<T1>(length: number, fill: T1, map?: any): T1[];
export default function createArray<T1 = undefined>(length: number, fill?: T1, map?: any): (T1 | undefined)[];
export default function createArray<T1>(length: number, fill?: T1, map?: any): (T1 | undefined)[] {
  const arr = new Array<T1 | undefined>(length);
  arr.fill(fill);
  return map ? arr.map(map) : arr;
}
