import {getAppWindow} from '@helpers/appWindow';

// * in the window the app is in (a PiP window takes the press the download comes of); the anchor goes on the tab's own
// * timer, which a PiP window closing does not take with it
export default function createDownloadAnchor(url: string, fileName: string, onRemove?: () => void) {
  const win = getAppWindow();
  const document = win.document;
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.target = '_blank';

  a.style.position = 'absolute';
  a.style.top = '1px';
  a.style.left = '1px';

  document.body.append(a);

  try {
    const clickEvent = document.createEvent('MouseEvents');
    clickEvent.initMouseEvent('click', true, false, win, 0, 0, 0, 0, 0, false, false, false, false, 0, null);
    a.dispatchEvent(clickEvent);
  } catch(e) {
    console.error('Download click error', e);
    try {
      a.click();
    } catch(e) {
      win.open(url as string, '_blank');
    }
  }

  setTimeout(() => {
    a.remove();
    onRemove && onRemove();
  }, 100);
}

/** The bytes saved to the disk under this name, their URL let go of once the save has them. */
export function saveBlobAs(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  createDownloadAnchor(url, fileName, () => URL.revokeObjectURL(url));
}
