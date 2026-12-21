/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

export default function setRichFocus(field: HTMLElement, selectNode?: Node | null, noCollapse?: boolean) {
  field.focus();
  if(selectNode &&
    selectNode.parentNode == field &&
    !selectNode.nextSibling &&
    !noCollapse) {
    field.removeChild(selectNode);
    selectNode = null;
  }

  const win = field.ownerDocument.defaultView;
  if(win && typeof win.getSelection === 'function' && typeof field.ownerDocument.createRange === 'function') {
    const range = field.ownerDocument.createRange();
    if(selectNode) {
      range.selectNode(selectNode);
    } else {
      range.selectNodeContents(field);
    }

    if(!noCollapse) {
      range.collapse(false);
    }

    const sel = win.getSelection();
    if(sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
}
