import {getAppWindow} from '@helpers/appWindow';

export default function cancelSelection() {
  const win = getAppWindow();
  if(win.getSelection) {
    const selection = win.getSelection();
    if(selection) {
      if(selection.empty) {
        selection.empty();
      } else if(selection.removeAllRanges) {
        selection.removeAllRanges();
      }
    }
    // @ts-ignore
  } else if(document.selection) {
    // @ts-ignore
    document.selection.empty();
  }
}
