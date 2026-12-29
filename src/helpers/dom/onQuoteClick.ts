import styles from '@components/instantViewStyles';
import Scrollable from '@components/scrollable';
import animateSomethingWithScroll from '@helpers/animateSomethingWithScroll';
import {requestAppWindowFrame} from '@helpers/appWindow';
import applyWithoutTransition from '@helpers/dom/applyWithoutTransition';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import findUpAnchorWithin from '@helpers/dom/findUpAnchorWithin';
import {TEXT_LINK_ATTRIBUTE, isUnderHiddenSpoiler} from '@helpers/dom/linkPress';
import {getCodeBlockClickTarget} from '@helpers/dom/codeBlockClick';
import pressCodeBlock from '@components/pressCodeBlock';
import liteMode from '@helpers/liteMode';
import withTimeout from '@helpers/schedulers/withTimeout';
import ScrollSaver from '@helpers/scrollSaver';

function isCutByFold(anchor: Element, quoteDiv: HTMLElement) {
  const box = quoteDiv.getBoundingClientRect();
  return Array.from(anchor.getClientRects()).some((rect) => rect.top < box.top - 1 || rect.bottom > box.bottom + 1);
}

/**
 * What acts on a press by itself as a whole — a rich page's media: a photo, a video, a file, a map, an embed, a
 * slideshow — rather than by the controls in it (tdesktop's media activation)
 */
export const OWN_PRESS_CLASS = 'has-own-press';

const QUOTE_CONTROL_SELECTOR = 'button:not(.quote-like-collapse), summary, input, label, select, textarea, ' +
  `[role="button"], [role="checkbox"], [role="switch"], [role="link"], [${TEXT_LINK_ATTRIBUTE}], .peer-title`;

const FOLDED_QUOTE_SELECTOR = '.quote-like-collapsable.is-truncated:not(.is-expanded)';
// * one that is long enough to fold: a quote marked collapsed that fits has neither class
export const FOLDABLE_QUOTE_SELECTOR = '.quote-like-collapsable.is-truncated, .quote-like-collapsable.is-expanded';

function* quotesAround(element: Element, selector: string) {
  let quote = element.closest<HTMLElement>(selector);
  for(; quote; quote = quote.parentElement?.closest<HTMLElement>(selector) ?? null) {
    yield quote;
  }
}

export function isCutByFoldedQuote(anchor: Element) {
  for(const quote of quotesAround(anchor, FOLDED_QUOTE_SELECTOR)) {
    if(isCutByFold(anchor, quote)) return true;
  }

  return false;
}

const FOLDABLE_CONTROLS = 'a, button, input, select, summary, textarea, iframe, [role="button"], [role="checkbox"]';

// * the controls made inert for a fold, whichever quote's keeper did it: a quote in a quote has one of its own, and the
// * outer one unfolding is seen by the outer one's
const madeInertByFold = new WeakSet<HTMLElement>();

/**
 * Keeps the controls in `element` that a folded quote cuts inert, out of the tab order and the accessibility tree, until
 * it unfolds, and unfolds the quotes around anything else focus reaches that a fold cuts (a scrollable block); for the
 * a11y layer. Only the controls made inert here are restored
 */
export function keepFoldCutControlsInert(element: HTMLElement) {
  const update = () => {
    const controls = Array.from(element.querySelectorAll<HTMLElement>(FOLDABLE_CONTROLS));
    const cuts = controls.map((control) => isCutByFoldedQuote(control));
    controls.forEach((control, idx) => {
      if(cuts[idx] && !control.inert) {
        control.inert = true;
        madeInertByFold.add(control);
      } else if(!cuts[idx] && madeInertByFold.delete(control)) {
        control.inert = false;
      }
    });
  };
  update();
  const cancelFrame = requestAppWindowFrame(update);
  const observer = new MutationObserver(update);
  observer.observe(element, {attributes: true, attributeFilter: ['class'], subtree: true});
  // * the fold class changes as the transition starts, the clipping is final only at its end
  const onFolded = (e: TransitionEvent) => (e.target as Element).classList?.contains('quote-like-collapsable') && update();
  element.addEventListener('transitionend', onFolded);
  const onFocus = (e: FocusEvent) => {
    const target = e.target as Element;
    if(isCutByFoldedQuote(target)) expandFoldedQuotesAround(target);
  };
  element.addEventListener('focusin', onFocus);
  return () => {
    cancelFrame();
    observer.disconnect();
    element.removeEventListener('transitionend', onFolded);
    element.removeEventListener('focusin', onFocus);
  };
}

function setQuoteExpanded(quoteDiv: HTMLElement, expanded: boolean) {
  quoteDiv.classList.toggle('is-expanded', expanded);
  quoteDiv.classList.toggle('is-truncated', !expanded);
  quoteDiv.querySelector(':scope > .quote-like-collapse')?.setAttribute('aria-expanded', '' + expanded);
}

/**
 * Anchor navigation measures immediately, so unfold synchronously. CSS can already clip a quote before its first
 * `is-truncated` measurement.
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
  // * media act as themselves, cut by a fold or not (a map is a link, which the fold would otherwise take); a press on
  // * a hidden spoiler reveals it (a touch screen presses the quote on mousedown, the spoiler on the click after it)
  const target = e.target as HTMLElement;
  const own = target?.closest?.(`.${OWN_PRESS_CLASS}`);
  if((own && quoteDiv.contains(own)) || (target?.closest?.('.spoiler') && isUnderHiddenSpoiler(target))) {
    return false;
  }

  // * a link in the quote opens, folded or not, as on Android: the quote folds and unfolds by a press
  // * anywhere else in it. But one the fold cuts goes where it does not read: a press on it unfolds the quote,
  // * and the next one, on the whole link, opens it
  const isTruncated = quoteDiv.classList.contains('is-truncated');
  const isExpanded = quoteDiv.classList.contains('is-expanded');
  const anchor = e.target ? findUpAnchorWithin(e.target, quoteDiv) : undefined;
  // * only the primary button presses a link here: another one's `mousedown` (a touch screen's press) is followed by no
  // * click to cancel
  const isPrimary = !(e as MouseEvent).button;
  // * (one unfolding is truncated still, by its height on the way: it is not folded again)
  if(anchor && !(isPrimary && isTruncated && !isExpanded && isCutByFold(anchor, quoteDiv))) {
    return false;
  }

  // * any other control in it acts as itself (a rich quote holds buttons, details, code blocks, media): as in tdesktop,
  // * the quote takes only a press nothing in it takes. Its code is copied, folded or not; a page does it itself
  const codeTarget = !anchor && target && getCodeBlockClickTarget(target);
  const control = !anchor && !codeTarget && target?.closest?.(QUOTE_CONTROL_SELECTOR);
  if((control && quoteDiv.contains(control)) || (codeTarget && target.closest(`.${styles.InstantView}`))) {
    return false;
  }

  const hasNoSelection = quoteDiv.ownerDocument.defaultView?.getSelection()?.isCollapsed;
  if(codeTarget) {
    // * a protected message's is not copied, as on Android
    if(!isPrimary || !hasNoSelection || target.closest('.no-forwards')) return false;
    cancelClickOrNextIfNotClick(e);
    pressCodeBlock(codeTarget);
    return true;
  }

  const isGood = isTruncated || isExpanded;
  if(isGood && hasNoSelection) {
    // * a touch presses on `mousedown`: the link's own click after it is not to open it either
    if(anchor) cancelClickOrNextIfNotClick(e);
    else cancelEvent(e);

    if(scrollable && createScrollSaver) {
      const hasAnimations = liteMode.isAvailable('animations');
      if(hasAnimations) {
        (quoteDiv as any).ignoreQuoteResize = Infinity;
      }

      const scrollSaver = createScrollSaver();
      scrollSaver.save();

      let onTransitionEnd: (e: TransitionEvent) => void;

      // * the quote's own transition: one of something in it (a details' arrow) may end first
      const animationPromise = hasAnimations ? withTimeout(new Promise<void>((resolve) => {
        onTransitionEnd = (e: TransitionEvent) => e.target === quoteDiv && resolve();
        quoteDiv.addEventListener('transitionend', onTransitionEnd);
      }), 1000).then(() => {
        quoteDiv.removeEventListener('transitionend', onTransitionEnd);
        delete (quoteDiv as any).ignoreQuoteResize;
      }) : Promise.resolve();

      animateSomethingWithScroll(animationPromise, scrollable, scrollSaver);
    }

    setQuoteExpanded(quoteDiv, !isExpanded);
    return true;
  }

  return false;
}
