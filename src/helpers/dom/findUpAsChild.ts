export default function findUpAsChild<T extends {parentElement: HTMLElement | null}>(
  el: T | null | undefined,
  parent: HTMLElement | null | undefined
): T | HTMLElement | null {
  if(!el || !parent) return null;
  if(el.parentElement === parent) return el;

  let current = el.parentElement;
  while(current) {
    if(current.parentElement === parent) {
      return current;
    }
    current = current.parentElement;
  }

  return null;
}
