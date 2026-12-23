import type {PageBlock} from '@layer';

export type RichQuoteRest = {
  holds: (text: string, offset?: number) => boolean,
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

export function setRichQuoteSource(element: HTMLElement, getId: () => string) {
  sources.set(element, getId);
  element.setAttribute(RICH_QUOTE_SOURCE_ATTRIBUTE, '');
}

export function setRichQuotePage(element: HTMLElement, getBlocks: () => PageBlock[], getRest?: RichQuotePage['getRest']) {
  pages.set(element, {getBlocks, getRest});
  element.setAttribute(RICH_QUOTE_PAGE_ATTRIBUTE, '');
}

export const findRichQuotePage = (container: ParentNode) => container.querySelector(`[${RICH_QUOTE_PAGE_ATTRIBUTE}]`);

export const getRichQuoteSource = (element: Element) => sources.get(element)?.();
export const getRichQuotePage = (element: Element) => pages.get(element)?.getBlocks();
export const getRichQuoteRest = (element: Element) => pages.get(element)?.getRest?.();
