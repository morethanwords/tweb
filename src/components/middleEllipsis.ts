import {FontFamily, FontSize, FontWeight} from '@config/font';
import getTextWidth from '@helpers/canvas/getTextWidth';
import mediaSizes from '@helpers/mediaSizes';
import clamp from '@helpers/number/clamp';
import sliceStart from '@helpers/string/sliceStart';
import {fastRaf} from '@helpers/schedulers';
import {hotEffect} from '@helpers/hotModule';
import {observeResize} from '@components/resizeObserver';

// Thanks to https://stackoverflow.com/a/49349813

/**
 * Attibute modifier to create middle ellipsis
 * When the attribute value is left blank the ellipsis will be in the middle
 * When positive the attribute value will be used as a percentage
 * When negative the attribute value will be used as character index counted from the end
 * @example
 *   <div data-middle-ellipsis>A Javascript solution to middle ellipsis</div>
 *   <div data-middle-ellipsis="20">A Javascript solution to middle ellipsis</div>
 *   <div data-middle-ellipsis="-3">A Javascript solution to middle ellipsis</div>
 */
type MappedElement = {
  text: string,
  textLength: number,
  from: number,
  multiplier: number,
  font: string,
  textWidth: number,
  elementWidth: number
};

const ellipsis = '…';
const TAG_NAME = 'middle-ellipsis-element';
const map: Map<MiddleEllipsisElement, MappedElement | null> = new Map();

// the text an element was cut from, what it shows and the width it was cut for: a re-inserted element (a list laid out anew) is cut from its whole text again unless its text changed meanwhile, and only if its width did
const cutTexts: WeakMap<HTMLElement, {text: string, shown: string, width: number}> = new WeakMap();

const testQueue: Set<MiddleEllipsisElement> = new Set();
const fontSize = '16px';
let pendingTest = false;

function setTestQueue() {
  if(pendingTest) {
    return;
  }

  pendingTest = true;
  fastRaf(() => {
    pendingTest = false;
    testQueueElements();
  });
}

function testQueueElements() {
  testQueue.forEach(testElement);
  testQueue.clear();
}

hotEffect(import.meta.hot, () => {
  const onResize = () => {
    for(const [key] of map) {
      testQueue.add(key);
    }

    setTestQueue();
  };

  window.addEventListener('resize', onResize, {capture: true, passive: true});
  return () => window.removeEventListener('resize', onResize, {capture: true});
});

function getElementWidth(element: MiddleEllipsisElement): number {
  const {getSize} = element;
  if(getSize) {
    return getSize();
  }

  const type = element.dataset.sizeType;
  if(type) {
    const mediaSize = mediaSizes.active;
    // @ts-ignore
    const size: MediaSize = mediaSize[type];
    return size.width;
  }

  // An inline element measures only the text it already shows. The space available for uncut text is the rest of its line.
  const line = element.parentElement;
  if(line && getComputedStyle(element).display === 'inline') {
    const preceding = document.createRange();
    preceding.setStart(line, 0);
    preceding.setEndBefore(element);
    return line.getBoundingClientRect().width - preceding.getBoundingClientRect().width;
  }

  return element.getBoundingClientRect().width;
}

function testElement(element: MiddleEllipsisElement) {
  let mapped = map.get(element);
  const firstTime = !mapped;

  if(!mapped) {
    const cut = cutTexts.get(element);
    const isCut = cut && cut.shown === element.textContent ? cut : undefined;
    const text = isCut ? isCut.text : (element.textContent ?? '');
    const textLength = text.length;
    const from = /* parseFloat(element.getAttribute(attributeName)) ||  */50;
    const multiplier = from > 0 ? from / 100 : 0;

    let fontSize = element.dataset.fontSize;
    if(fontSize && +fontSize) fontSize += 'px';
    const font = `${element.dataset.fontWeight || FontWeight} ${fontSize || FontSize} ${FontFamily}`;

    const textWidth = getTextWidth(text, font);
    const elementWidth = getElementWidth(element);
    mapped = {text, textLength, from, multiplier, font, textWidth, elementWidth};
    map.set(element, mapped);

    if(isCut && isCut.width === elementWidth) {
      return;
    }
  }

  const {text, from, multiplier, font, textWidth} = mapped;
  let {elementWidth} = mapped;

  const newElementWidth = getElementWidth(element);
  const widthChanged = firstTime || elementWidth !== newElementWidth;
  !firstTime && widthChanged && (mapped.elementWidth = elementWidth = newElementWidth);

  if(widthChanged) {
    if(textWidth > elementWidth) {
      element.setAttribute('title', text);
      let smallerText = text;
      let smallerWidth = elementWidth;
      while(smallerText.length > 3) {
        const smallerTextLength = smallerText.length;
        const half = multiplier &&
          clamp(multiplier * smallerTextLength << 0, 1, smallerTextLength - 2) ||
          Math.max(smallerTextLength + from - 1, 1);
        const half1 = sliceStart(smallerText, half).replace(/\s*$/, '');
        const half2 = smallerText.substr(half + 1).replace(/^[\udc00-\udfff]?\s*/, '');
        smallerText = half1 + half2;
        smallerWidth = getTextWidth(smallerText + ellipsis, font);
        if(smallerWidth < elementWidth) {
          const shown = half1 + ellipsis + half2;
          element.textContent = shown;
          cutTexts.set(element, {text, shown, width: elementWidth});
          break;
        }
      }

      mapped.elementWidth = getElementWidth(element);
    } else {
      element.removeAttribute('title');
      const cut = cutTexts.get(element);
      if(cut && cut.shown === element.textContent) {
        element.textContent = cut.text;
        cutTexts.delete(element);
        mapped.elementWidth = getElementWidth(element);
      }
    }
  }
}

export class MiddleEllipsisElement extends HTMLElement {
  public getSize?: () => number;

  public static create() {
    // the registered class: after a hot update this module's class is a copy, which the element registry does not know
    return new (customElements.get(TAG_NAME) as typeof MiddleEllipsisElement)();
  }

  public observeWidth() {
    let width = Infinity;
    this.getSize = () => width;
    return observeResize(this, ({contentRect}) => {
      if(!contentRect.width) return;
      width = contentRect.width;
      testElement(this);
    });
  }

  connectedCallback() {
    map.set(this, null);
    if(this.dataset.sizeType || this.getSize) {
      testElement(this);
    } else {
      testQueue.add(this);
      setTestQueue();
    }
  }

  disconnectedCallback() {
    const deleted = map.delete(this);
    testQueue.delete(this);
  }
}

if(!customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, MiddleEllipsisElement);
}

// a method edited here takes effect on the elements on screen, without a reload (see @helpers/hotRegistry)
if(import.meta.hot) import.meta.hot.accept();
