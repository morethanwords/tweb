import styles from '@components/instantViewStyles';
import findUpClassName from '@helpers/dom/findUpClassName';

/**
 * Whether a click landed inside a rich message's page. The page handles its own media, map and
 * buttons, so the bubble's handlers must leave such a click alone.
 */
export function isRichMessageTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.RichMessage);
}

export function isRichMessageButtonTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.PageButton);
}

export function isRichMessageTableTarget(target: EventTarget) {
  return !!findUpClassName(target, styles.TableWrapper);
}

export function isRichMessageActionTarget(target: EventTarget) {
  return isRichMessageButtonTarget(target) || !!findUpClassName(target, styles.MediaViewable);
}
