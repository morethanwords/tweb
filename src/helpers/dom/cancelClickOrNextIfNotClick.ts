import cancelEvent from '@helpers/dom/cancelEvent';
import {getOverlayRoot} from '@helpers/appWindow';

/**
 * Cancels a press, or the click that follows it when the press is not one (a touch screen presses on `mousedown`). A
 * press that ends in no click - a drag - leaves nothing armed: the next press, of a pointer or a key, takes the
 * cancelling off before its own click, as `swallowNextClick` does for the click that ends a drag. The middle button's
 * press ends in `auxclick`, with no click after it: there is nothing more to cancel
 */
export default function cancelClickOrNextIfNotClick(e: Event) {
  if(e.type === 'click' || e.type === 'auxclick') {
    cancelEvent(e);
    return;
  }

  const root = getOverlayRoot();
  const doc = root.ownerDocument;
  const disarm = () => {
    root.removeEventListener('click', onClick, {capture: true});
    doc.removeEventListener('pointerdown', disarm, {capture: true});
    doc.removeEventListener('keydown', disarm, {capture: true});
  };
  const onClick = (e: Event) => {
    disarm();
    cancelEvent(e);
  };

  root.addEventListener('click', onClick, {capture: true});
  doc.addEventListener('pointerdown', disarm, {capture: true});
  doc.addEventListener('keydown', disarm, {capture: true});
}
