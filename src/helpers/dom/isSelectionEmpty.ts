import {getAppWindow} from '@helpers/appWindow';

/**
 * Whether nothing is selected — nothing of `within`, when it is given, in any of the ranges (Firefox has many); with
 * `caret`, a caret in it counts too (a press that may start a selection)
 */
export default function isSelectionEmpty(selection = getAppWindow().getSelection(), within?: Node, caret?: boolean) {
  if(!selection?.rangeCount) {
    return true;
  }

  if(!within) {
    const selectionRange = selection.getRangeAt(0);
    return selectionRange.collapsed || !selectionRange.START_TO_END;
  }

  for(let i = 0; i < selection.rangeCount; ++i) {
    const range = selection.getRangeAt(i);
    if((caret || !range.collapsed) && range.intersectsNode(within)) {
      return false;
    }
  }

  return true;
}
