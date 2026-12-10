import type {PageBlock} from '@layer';

/*
 * What a rich message is drawn from, for a quote of what is selected in it (`richQuoteSelection`): the blocks of the
 * message shown, and which of its texts each element draws (`getRichQuoteNodeId`); and, for a jump to a reply's quote,
 * the rest of a part that holds it. What draws them says so; nothing else is in here, so what draws them takes nothing
 * else in.
 */

/** The rest of a part of a rich message, not shown yet */
export type RichQuoteRest = {
  /** whether it has the quote of `text` (as the message's texts read it) from `offset` in them: the part does not show all of it */
  holds: (text: string, offset?: number) => boolean,
  /** asks for it at once and shows it once `after` has settled; whether it was shown */
  open: (after: Promise<unknown>) => Promise<boolean>
};

type RichQuotePage = {
  getBlocks: () => PageBlock[],
  getRest?: () => RichQuoteRest | undefined
};

const sources: WeakMap<Element, () => string> = new WeakMap();
const pages: WeakMap<Element, RichQuotePage> = new WeakMap();
export const RICH_QUOTE_SOURCE_ATTRIBUTE = 'data-rich-quote-source';
export const RICH_QUOTE_PAGE_ATTRIBUTE = 'data-rich-quote-page';

/** Says which text of a rich message `element` draws, as long as it draws it */
export function setRichQuoteSource(element: HTMLElement, getId: () => string) {
  sources.set(element, getId);
  element.setAttribute(RICH_QUOTE_SOURCE_ATTRIBUTE, '');
}

/**
 * Says what rich message `element` draws: the blocks of the one shown (a whole one loaded for a part, say), and how
 * the rest of a part is opened, as long as it has one not shown
 */
export function setRichQuotePage(element: HTMLElement, getBlocks: () => PageBlock[], getRest?: RichQuotePage['getRest']) {
  pages.set(element, {getBlocks, getRest});
  element.setAttribute(RICH_QUOTE_PAGE_ATTRIBUTE, '');
}

/** The rich message drawn in `container` (a bubble's text) */
export const findRichQuotePage = (container: ParentNode) => container.querySelector(`[${RICH_QUOTE_PAGE_ATTRIBUTE}]`);

export const getRichQuoteSource = (element: Element) => sources.get(element)?.();
export const getRichQuotePage = (element: Element) => pages.get(element)?.getBlocks();
export const getRichQuoteRest = (element: Element) => pages.get(element)?.getRest?.();
