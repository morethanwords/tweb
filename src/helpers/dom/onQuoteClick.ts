import Scrollable from '@components/scrollable';
import animateSomethingWithScroll from '@helpers/animateSomethingWithScroll';
import applyWithoutTransition from '@helpers/dom/applyWithoutTransition';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import findUpAnchorWithin from '@helpers/dom/findUpAnchorWithin';
import liteMode from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';
import ScrollSaver from '@helpers/scrollSaver';

function isCutByFold(anchor: Element, quoteDiv: HTMLElement) {
  const box = quoteDiv.getBoundingClientRect();
  return Array.from(anchor.getClientRects()).some((rect) => rect.top < box.top - 1 || rect.bottom > box.bottom + 1);
}

const FOLDED_QUOTE_SELECTOR = '.quote-like-collapsable.is-truncated:not(.is-expanded)';

/** The quotes of `selector` that `element` is in, the nearest first. */
function* quotesAround(element: Element, selector: string) {
  let quote = element.closest<HTMLElement>(selector);
  for(; quote; quote = quote.parentElement?.closest<HTMLElement>(selector)) {
    yield quote;
  }
}

/**
 * Whether a link stands in a folded quote whose fold cuts it, the nearest or one further out: a press on it unfolds the
 * quote rather than following it (`onQuoteClick`), and till then it is not to be reached as a whole link
 */
export function isCutByFoldedQuote(anchor: Element) {
  for(const quote of quotesAround(anchor, FOLDED_QUOTE_SELECTOR)) {
    if(isCutByFold(anchor, quote)) return true;
  }

  return false;
}

function setQuoteExpanded(quoteDiv: HTMLElement, expanded: boolean) {
  quoteDiv.classList.toggle('is-expanded', expanded);
  quoteDiv.classList.toggle('is-truncated', !expanded);
  quoteDiv.querySelector(':scope > .quote-like-collapse')?.setAttribute('aria-expanded', '' + expanded);
}

/**
 * Unfolds every folded quote around `element`, so that it is not under a fold: a jump to an anchor in one. At once,
 * with no transition: the jump measures where it goes right after. A quote is folded by its style before it is first
 * measured (`is-truncated` comes with that): one that cuts what it holds now is folded too — a page opened at an anchor
 */
export function expandFoldedQuotesAround(element: Element) {
  const folded = [...quotesAround(element, '.quote-like-collapsable:not(.is-expanded)')]
  .filter((quote) => quote.classList.contains('is-truncated') || quote.scrollHeight - quote.clientHeight > 1);
  if(folded.length) {
    applyWithoutTransition(folded, () => folded.forEach((quote) => setQuoteExpanded(quote, true)));
  }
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

    setQuoteExpanded(quoteDiv, !isExpanded);
    return true;
  }

  return false;
}
