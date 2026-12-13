import {JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import liteMode from '@helpers/liteMode';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {getMessageEntityForEmojiWithDocId} from '@lib/richTextProcessor/getMessageEntityFromDocIdOrEmoji';
import createMiddleware from '@helpers/solid/createMiddleware';
import A11yButton from '@components/a11yButton';
import {IconTsx} from '@components/iconTsx';
import styles from '@components/news/news.module.scss';

/**
 * A choice among News's chips — a topic of interest, a chat folder, a language — picked or not, as the iOS client
 * has them: picked, the chip fills with the accent from where it was pressed.
 */

/** The fill growing over a chip picked, and drawing back from one let go. */
const FILL_DURATION = 420;
const UNFILL_DURATION = 260;
/** The reduced level's fill fades instead. */
const FADE_DURATION = 180;
/** The emoji of a chip picked pops as the fill reaches it. */
const POP_DURATION = 460;
const POP_DELAY = 60;

/**
 * The fill of a chip picked (`choose`) or let go, from where it was pressed — from its middle, pressed with a key: a
 * circle growing over it, and its emoji popping, or drawing back to there. Reduced, it fades.
 */
function animateFill(chip: HTMLElement, fill: HTMLElement, emoji: HTMLElement | undefined, e: MouseEvent, choose: boolean) {
  if(!liteMode.isAvailable('animations')) return;
  fill.getAnimations().forEach((animation) => animation.cancel());
  if(!liteMode.isAvailable('motion')) {
    fill.animate([{clipPath: 'none', opacity: +!choose}, {clipPath: 'none', opacity: +choose}], {
      duration: FADE_DURATION,
      easing: 'ease-out'
    });
    return;
  }

  // * the press in the chip's own size: it gives a little while pressed
  const rect = chip.getBoundingClientRect();
  const scale = rect.width / chip.offsetWidth || 1;
  const width = chip.offsetWidth, height = chip.offsetHeight;
  const x = e.detail ? (e.clientX - rect.left) / scale : width / 2;
  const y = e.detail ? (e.clientY - rect.top) / scale : height / 2;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y));
  const point = `circle(0px at ${x}px ${y}px)`, whole = `circle(${radius}px at ${x}px ${y}px)`;
  fill.animate([{clipPath: choose ? point : whole}, {clipPath: choose ? whole : point}], choose ? {
    duration: FILL_DURATION,
    easing: 'cubic-bezier(.2, 0, 0, 1)'
  } : {
    duration: UNFILL_DURATION,
    easing: 'cubic-bezier(.3, 0, .8, .15)'
  });

  if(choose && emoji) {
    emoji.animate([
      {transform: 'scale(.6)'},
      {transform: 'scale(1.25)', offset: .55},
      {transform: 'scale(1)'}
    ], {duration: POP_DURATION, delay: POP_DELAY, easing: 'ease-out', fill: 'backwards'});
  }
}

/** A chip that does something rather than being picked: "Other", which opens the list of every language. */
export function NewsChipButton(props: {onClick: () => void, icon?: Icon, children: JSX.Element}) {
  return (
    <A11yButton class={styles.interest} onClick={props.onClick}>
      <span class={styles.interestContent}>
        {props.children}
        {props.icon && <IconTsx icon={props.icon} class={styles.chipIcon} />}
      </span>
    </A11yButton>
  );
}

export default function NewsChip(props: {
  chosen: boolean,
  onToggle: () => void,
  emoji?: string,
  /** the emoji drawn as this custom emoji, `emoji` standing for it where it cannot be */
  emojiDocumentId?: DocId,
  children: JSX.Element
}) {
  let fill: HTMLElement, fillEmoji: HTMLElement;
  const middleware = createMiddleware().get();
  const emoji = () => {
    const {emoji, emojiDocumentId} = props;
    if(!emojiDocumentId) {
      return emoji && wrapEmojiText(emoji);
    }

    const text = emoji || '⭐';
    return wrapRichText(text, {
      entities: [getMessageEntityForEmojiWithDocId({docId: emojiDocumentId, emoji: text})],
      middleware
    });
  };
  const content = (emojiRef?: (element: HTMLElement) => void) => (
    <>
      {(props.emoji || props.emojiDocumentId) && (
        <span ref={emojiRef} class={styles.interestEmoji} aria-hidden="true">{emoji()}</span>
      )}
      {props.children}
    </>
  );

  return (
    <A11yButton
      class={classNames(styles.interest, props.chosen && styles.interestChosen)}
      aria-pressed={props.chosen}
      onClick={(e: MouseEvent) => {
        animateFill(e.currentTarget as HTMLElement, fill, fillEmoji, e, !props.chosen);
        props.onToggle();
      }}
    >
      <span class={styles.interestContent}>{content()}</span>
      {/* the chip picked, over it: what it says once more, for the eye alone */}
      <span ref={fill} class={classNames(styles.interestContent, styles.interestFill, 'btn-color-primary')} aria-hidden="true">
        {content((element) => fillEmoji = element)}
      </span>
    </A11yButton>
  );
}
