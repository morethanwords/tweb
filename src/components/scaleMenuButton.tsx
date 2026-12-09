import A11yButton from '@components/a11yButton';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import cancelEvent from '@helpers/dom/cancelEvent';
import noop from '@helpers/noop';
import classNames from '@helpers/string/classNames';
import I18n from '@lib/langPack';
import styles from '@components/scaleMenuButton.module.scss';

/**
 * A menu's "A 100% A": what a page shows made smaller or bigger, a step at a time (Instant View's text, a PDF). Each A is
 * an item of the menu of its own, which the arrow keys reach (getEnabledMenuItems); the row itself does nothing.
 */
export default function scaleMenuButton(props: {scale: () => number, onChange: (bigger: boolean) => void}): ButtonMenuItemOptionsVerifiable {
  const onClick = (bigger: boolean, e: MouseEvent) => {
    cancelEvent(e);
    props.onChange(bigger);
  };

  const element = (
    <span class={classNames('btn-menu-item', styles.ScaleMenu)}>
      <A11yButton
        as="span"
        role="menuitem"
        class={classNames(styles.ScaleMenuSmaller, 'hover-effect')}
        aria-label={I18n.format('MediaZoomOut', true)}
        onClick={(e) => onClick(false, e)}
      >A</A11yButton>
      {/* told as it changes, the focus staying on the A pressed */}
      <span class={styles.ScaleMenuScale} aria-live="polite" aria-atomic="true">{Math.round(props.scale() * 100) + '%'}</span>
      <A11yButton
        as="span"
        role="menuitem"
        class={classNames(styles.ScaleMenuBigger, 'hover-effect')}
        aria-label={I18n.format('MediaZoomIn', true)}
        onClick={(e) => onClick(true, e)}
      >A</A11yButton>
    </span>
  ) as HTMLElement;

  return {element, onClick: noop};
}
