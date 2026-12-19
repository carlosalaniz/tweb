// text that is always left to right (a code, a handle) inside a sentence of either direction
export default function wrapLeftToRight(text: string) {
  const span = document.createElement('span');
  span.dir = 'ltr';
  span.textContent = text;
  return span;
}
