export default function selectElementContents(el: HTMLElement) {
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  const sel = el.ownerDocument.defaultView?.getSelection();
  if(!sel) {
    return;
  }

  sel.removeAllRanges();
  sel.addRange(range);
}
