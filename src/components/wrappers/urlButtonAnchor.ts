import htmlToDocumentFragment from '@helpers/dom/htmlToDocumentFragment';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';

/** Marks the link a link button is: a bubble underlines its links, a button is not underlined. */
export const RICH_BUTTON_LINK_CLASS = 'rich-button-link';

export function createUrlButtonAnchor(url: string) {
  const fragment = wrapRichText(' ', {
    entities: [{
      _: 'messageEntityTextUrl',
      length: 1,
      offset: 0,
      url
    }]
  });

  const anchor = htmlToDocumentFragment(fragment).firstElementChild as HTMLAnchorElement;
  anchor.classList.add(RICH_BUTTON_LINK_CLASS);
  return anchor;
}

const copiedAttributes = new WeakMap<HTMLElement, string[]>();

export function copyUrlButtonAnchor(anchor: HTMLAnchorElement, element: HTMLElement) {
  const names = anchor.getAttributeNames().filter((name) => name !== 'class');
  copiedAttributes.get(element)?.forEach((name) => {
    if(!names.includes(name)) element.removeAttribute(name);
  });
  names.forEach((name) => element.setAttribute(name, anchor.getAttribute(name)));
  copiedAttributes.set(element, names);
}
