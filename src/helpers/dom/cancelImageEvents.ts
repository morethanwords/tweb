import cancelEvent from '@helpers/dom/cancelEvent';
import {bindActiveWindowListener} from '@helpers/appWindow';

export default function cancelImageEvents() {
  // Follow the active window so these still fire in a Document PiP window (the events fire on the PiP
  // document there, not the tab's) — else images become draggable and show the native context menu.

  bindActiveWindowListener((w) => w.document, 'dragstart', (e) => {
    const target = e.target as HTMLElement;
    // * a row that is a link would be dragged by the browser instead of the selection or the order: no mouseup comes then
    if(target?.tagName === 'IMG' || target?.closest?.('.chatlist-chat, .search-super.is-selecting .search-super-item')) {
      e.preventDefault();
      return false;
    }
  });

  bindActiveWindowListener((w) => w.document, 'contextmenu', (e) => {
    if((e.target as HTMLElement).tagName === 'IMG' && !(window as any).appMediaViewer) {
      cancelEvent(e);
    }
  });
}
