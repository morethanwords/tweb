import showPeerPopup from '@components/popups/peer';
import wrapLinkAddress from '@components/linkAddress';
import createPressHold from '@helpers/dom/pressHold';
import styles from '@components/popups/confirmOpenUrl.module.scss';

/**
 * Asks before opening a link whose address was not shown (a masked link, a tg:// link this client cannot open, a
 * widget's link), with its address written out as text. Open follows `anchor` as a plain link within that press of the
 * button, while the browser still takes it as the user's doing; `onClose` runs once the popup is gone, either way.
 */
export default function confirmOpenUrl(anchor: HTMLAnchorElement, onClose?: () => void) {
  // * text, not a link: only Open opens it. A press on the address, where the second press of the double click that
  // * brought the popup up can land, does nothing
  const address = wrapLinkAddress(anchor.href);
  // * and Open, which the length of the address moves to where the sender wants, takes no press of the run that brought
  // * the question up (that double click, a widget's taps)
  const hold = createPressHold();
  showPeerPopup('popup-masked-url ' + styles.popup, {
    titleLangKey: 'OpenUrlTitle',
    descriptionLangKey: 'OpenUrlAlert2',
    descriptionLangArgs: [address],
    // * however long the address, the buttons stay in the window with its start, where the host is
    scrollable: true,
    onShow: hold.start,
    buttons: [{
      langKey: 'Open',
      callback: () => {
        if(!hold.take()) {
          return false;
        }

        // * in the popup's document for the press, for the document's own listeners of link clicks (autologin)
        address.after(anchor);
        anchor.click();
        anchor.remove();
      }
    }],
    onCloseAfterTimeout: () => {
      hold.dispose();
      onClose?.();
    }
  });
}

/**
 * Asks before a link goes where its address points - a masked link's real address, a tg:// link this client cannot
 * open - and Open follows a copy of it, without the `onclick` that asked.
 */
export function confirmOpenLink(element: HTMLAnchorElement) {
  const anchor = element.cloneNode(true) as HTMLAnchorElement;
  anchor.removeAttribute('onclick');
  confirmOpenUrl(anchor);
}
