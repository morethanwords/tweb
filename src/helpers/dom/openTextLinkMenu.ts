import {ButtonMenuItemOptions, ButtonMenuSync} from '@components/buttonMenu';
import contextMenuController from '@helpers/contextMenuController';
import positionMenu, {getMenuPointUnder} from '@helpers/positionMenu';
import {getOverlayRoot} from '@helpers/appWindow';
import {holdLinkPlate} from '@helpers/dom/linkPress';

/**
 * The menu a link in the text opens when it is clicked (a formatted date, a bank card number): at the
 * pointer, or under the link when a key pressed it, with the link lit for as long as it is open.
 * `reposition` places it again once it has grown.
 */
export default function openTextLinkMenu(options: {
  link: HTMLElement,
  event: MouseEvent,
  buttons: ButtonMenuItemOptions[],
  onClose?: () => void
}) {
  const {link, event, buttons, onClose} = options;
  const menu = ButtonMenuSync({buttons});
  menu.classList.add('contextmenu');
  getOverlayRoot().append(menu);

  // a click a key made has no point of its own: the menu opens at the link's inline start
  const point: Pick<Touch, 'pageX' | 'pageY'> = event.detail ? event : getMenuPointUnder(link);

  const reposition = () => positionMenu(point as Touch, menu);
  reposition();

  // a link that says it opens a menu says whether it is open
  const hasPopup = link.hasAttribute('aria-haspopup');
  hasPopup && link.setAttribute('aria-expanded', 'true');

  const releaseLinkPlate = holdLinkPlate(link);
  contextMenuController.openBtnMenu(menu, () => {
    hasPopup && link.setAttribute('aria-expanded', 'false');
    releaseLinkPlate?.();
    onClose?.();
    setTimeout(() => menu.remove(), 300);
  }, link);

  return {menu, reposition};
}
