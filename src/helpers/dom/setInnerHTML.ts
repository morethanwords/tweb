// import I18n from '@lib/langPack';

export default function setInnerHTML(elem: Element, html: string | DocumentFragment | Element) {
  // * `auto` once the content is in: for every child put into a `dir="auto"` element, or into one without a `dir` below
  // * such an element, Chromium looks through the whole content for its first letter again, and a text of emoji is
  // * thousands of children and no letter at all. A direction of its own keeps the element out of that meanwhile
  elem.setAttribute('dir', 'ltr');
  if(html === undefined) {
    elem.replaceChildren();
  } else if(typeof(html) === 'string') {
    if(!html) elem.replaceChildren();
    else elem.textContent = html;
  } else {
    elem.replaceChildren(html);
  }

  setDirection(elem);
}

export function setDirection(elem: Element) {
  // if(!I18n.isRTL) {
  elem.setAttribute('dir', 'auto');
  // }
}

export function getDirection(): 'auto' {
  return 'auto';
}
