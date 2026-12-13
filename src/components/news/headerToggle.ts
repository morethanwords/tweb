import {createEffect, createRoot, on} from 'solid-js';
import Modes from '@config/modes';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import liteMode from '@helpers/liteMode';
import ButtonIcon from '@components/buttonIcon';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {isNewsCovered, isNewsOpen, setNewsOpen} from '@components/news/openState';
import {isNewsAvailable} from '@components/news/access';
import {createNewspaperIcon, NEWSPAPER_SCROLL} from '@components/news/newspaperIcon';
import styles from '@components/news/headerToggle.module.scss';

const EASE = 'cubic-bezier(.45, 0, .3, 1)';

/**
 * News coming on screen — opened, or back from under a chat — as the iOS client's News tab does as it is picked: what
 * the filled page says scrolls up through it by a page — out at the top, the same in from the bottom — while the
 * page's top dips and springs back past its height into place; its bottom edge stands (the stylesheet scales it from
 * there). Movement, so only with the full animations: below that the stylesheet crossfades the two newspapers where
 * they stand, as it does when News goes.
 */
function scrollThrough(filled: SVGSVGElement) {
  const content = filled.querySelector<SVGGElement>('[data-scroll]');
  [filled, content].forEach((element) => element.getAnimations().forEach((animation) => animation.cancel()));
  content.animate([
    {transform: 'translateY(0)'},
    {transform: `translateY(${-NEWSPAPER_SCROLL}px)`}
  ], {duration: 420, delay: 20, easing: 'cubic-bezier(.4, 0, .2, 1)'});
  // * a calm spring: the top dips a little and hardly overshoots
  filled.animate([
    {transform: 'scaleY(1)', easing: EASE},
    {transform: 'scaleY(.92)', offset: .3, easing: EASE},
    {transform: 'scaleY(1.03)', offset: .62, easing: EASE},
    {transform: 'scaleY(1)'}
  ], {duration: 520});
}

/**
 * News beside the chat list's search (`sidebarLeft`): the newspaper's outline while News is not on screen — closed,
 * or under a chat opened from the list — filled in the accent while it is. A press shows it (`onOpen`: in the empty
 * chat column, which a chat open is closed for) or closes it. None for an account News is not for (`isNewsAvailable`).
 */
export default function createNewsHeaderToggle(options: {onOpen: () => void}) {
  const button = ButtonIcon(' sidebar-news-button', {ariaLabel: 'News', asDiv: !Modes.a11y});
  button.classList.add(styles.toggle);
  const filled = createNewspaperIcon({class: styles.filled, filled: true});
  button.append(createNewspaperIcon({class: styles.outline}), filled);
  const shown = () => isNewsOpen() && !isNewsCovered();

  // * News on screen closes; under a chat — one from the list, or one opened from a post, which News is open under
  // * though not seen — it comes back, as the iOS client's News tab pressed again goes back to its top
  attachClickEvent(button, () => {
    if(shown() && !hotReloadGuard.appImManager.chat?.peerId) setNewsOpen(false);
    else options.onOpen();
  });

  // * for as long as the chat list, which is the tab's own
  createRoot(() => {
    createEffect(() => {
      button.classList.toggle('hide', !isNewsAvailable());
    });

    createEffect(() => {
      const open = shown();
      button.classList.toggle(styles.open, open);
      button.setAttribute('aria-pressed', '' + open);
    });

    createEffect(on(shown, (open) => {
      if(open && liteMode.isAvailable('motion') && button.isConnected) {
        scrollThrough(filled);
      }
    }, {defer: true}));
  });

  return button;
}
