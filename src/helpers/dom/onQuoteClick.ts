import Scrollable from '@components/scrollable';
import animateSomethingWithScroll from '@helpers/animateSomethingWithScroll';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import findUpAnchorWithin from '@helpers/dom/findUpAnchorWithin';
import liteMode from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';
import ScrollSaver from '@helpers/scrollSaver';

/** Whether the fold of a folded quote cuts the link: a line of it is not all on the screen, the rest of its address hidden. */
function isCutByFold(anchor: Element, quoteDiv: HTMLElement) {
  const box = quoteDiv.getBoundingClientRect();
  return Array.from(anchor.getClientRects()).some((rect) => rect.top < box.top - 1 || rect.bottom > box.bottom + 1);
}

export default function onQuoteClick(
  e: Event,
  quoteDiv: HTMLElement,
  scrollable?: Scrollable,
  createScrollSaver?: () => ScrollSaver
) {
  // * a link in the quote opens, folded or not, as on Android: the quote folds and unfolds by a press
  // * anywhere else in it. But one the fold cuts goes where it does not read: a press on it unfolds the quote,
  // * and the next one, on the whole link, opens it
  const isTruncated = quoteDiv.classList.contains('is-truncated');
  const isExpanded = quoteDiv.classList.contains('is-expanded');
  const anchor = findUpAnchorWithin(e.target, quoteDiv);
  // * only the primary button presses a link here: another one's `mousedown` (a touch screen's press) is followed by no
  // * click to cancel
  const isPrimary = !(e as MouseEvent).button;
  // * (one unfolding is truncated still, by its height on the way: it is not folded again)
  if(anchor && !(isPrimary && isTruncated && !isExpanded && isCutByFold(anchor, quoteDiv))) {
    return false;
  }

  const isGood = isTruncated || isExpanded;
  if(isGood && quoteDiv.ownerDocument.defaultView.getSelection().isCollapsed) {
    // * a touch presses on `mousedown`: the link's own click after it is not to open it either
    if(anchor) cancelClickOrNextIfNotClick(e);
    else cancelEvent(e);

    if(createScrollSaver) {
      const hasAnimations = liteMode.isAvailable('animations');
      if(hasAnimations) {
        (quoteDiv as any).ignoreQuoteResize = Infinity;
      }

      const scrollSaver = createScrollSaver();
      scrollSaver.save();

      let onTransitionEnd: (e: TransitionEvent) => void;

      const animationPromise = hasAnimations ? Promise.race([
        pause(1000).then(() => {
          quoteDiv.removeEventListener('transitionend', onTransitionEnd);
        }),
        new Promise<void>((resolve) => {
          onTransitionEnd = (e: TransitionEvent) => {
            if(e.target === quoteDiv) {
              resolve();
              delete (quoteDiv as any).ignoreQuoteResize;
            }
          };

          quoteDiv.addEventListener('transitionend', onTransitionEnd, {once: true});
        })
      ]) : Promise.resolve();

      animateSomethingWithScroll(animationPromise, scrollable, scrollSaver);
    }

    quoteDiv.classList.toggle('is-expanded');
    quoteDiv.classList.toggle('is-truncated', isExpanded);
    quoteDiv.querySelector(':scope > .quote-like-collapse')?.setAttribute('aria-expanded', '' + !isExpanded);
    return true;
  }

  return false;
}
