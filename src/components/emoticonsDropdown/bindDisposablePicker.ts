import type {EmoticonsDropdown} from '@components/emoticonsDropdown';
import createFocusTrap from '@helpers/dom/focusTrap';

/** `onClose` runs as it starts closing, `onClosed` before it is destroyed. */
export default function bindDisposablePicker(dropdown: EmoticonsDropdown, options: {
  returnFocusTo?: HTMLElement,
  onClose?: () => void,
  onClosed?: () => void
} = {}) {
  const focusTrap = createFocusTrap(dropdown.getElement());
  dropdown.addEventListener('opened', () => focusTrap.activate(options.returnFocusTo), {once: true});
  dropdown.addEventListener('close', () => {
    options.onClose?.();
    focusTrap.deactivate();
  });
  dropdown.addEventListener('closed', () => {
    options.onClosed?.();
    dropdown.hideAndDestroy();
  });
}
