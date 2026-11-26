import styles from '@components/instantViewStyles';
import findUpClassName from '@helpers/dom/findUpClassName';

/**
 * Whether a click landed inside a rich message's page. The page handles its own media, map and
 * buttons, so the bubble's handlers must leave such a click alone.
 */
export function isRichMessageTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.RichMessage);
}

/** A press inside a button of the page — on its label's custom emoji too — is the button's alone. */
export function isRichMessageButtonTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.PageButton);
}

export function isRichMessageTableTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.TableWrapper);
}

/** A press on what the page acts on by itself: a button, or media it opens in the viewer. */
export function isRichMessageActionTarget(target: EventTarget) {
  return isRichMessageButtonTarget(target) || !!findUpClassName(target, styles.MediaViewable);
}
