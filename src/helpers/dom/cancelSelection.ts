import {getAppWindow} from '@helpers/appWindow';

export default function cancelSelection() {
  const win = getAppWindow();
  if(win.getSelection) {
    if(win.getSelection().empty) {
      win.getSelection().empty();
    } else if(win.getSelection().removeAllRanges) {
      win.getSelection().removeAllRanges();
    }
    // @ts-ignore
  } else if(document.selection) {
    // @ts-ignore
    document.selection.empty();
  }
}
