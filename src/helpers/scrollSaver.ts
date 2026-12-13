import type Scrollable from '@components/scrollable';
import type {ScrollableContextValue} from '@components/scrollable2';
import {MOUNT_CLASS_TO} from '@config/debug';
import {IS_SAFARI} from '@environment/userAgent';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import getOffsetTopIn from '@helpers/dom/getOffsetTopIn';
import {fastRaf} from '@helpers/schedulers';

type Edge = 'top' | 'bottom';

type SavedRect = Pick<DOMRect, 'top' | 'bottom' | 'height'>;

export default class ScrollSaver {
  private scrollHeight: number;
  private scrollHeightMinusTop: number;
  private scrollTop: number;
  private scrolledToEnd: boolean;
  private clientHeight: number;
  private elements: {element: HTMLElement, rect: SavedRect}[];
  private edge: Edge;

  /**
   * @param inLayout where the elements stand is read in the container's own px, through their offsets
   * (`getOffsetTopIn`), rather than on the screen: a transform playing on the list, or on the container, as it is
   * saved and restored (a list zoomed in as it is made anew, a column scaled as it opens) moves nothing then. The
   * container has to be positioned
   */
  constructor(
    private scrollable: Scrollable | ScrollableContextValue,
    private query: string,
    private reverse: boolean,
    private inLayout?: boolean
  ) {

  }

  private measure(element: HTMLElement): SavedRect {
    if(!this.inLayout) {
      return element.getBoundingClientRect();
    }

    const top = getOffsetTopIn(element, this.container) - this.container.scrollTop;
    return {top, bottom: top + element.offsetHeight, height: element.offsetHeight};
  }

  private measureContainer(): SavedRect {
    if(!this.inLayout) {
      return this.container.getBoundingClientRect();
    }

    const height = this.container.clientHeight;
    return {top: 0, bottom: height, height};
  }

  private get container() {
    return this.scrollable.container;
  }

  public getSaved() {
    return {
      scrollHeight: this.scrollHeight,
      scrollTop: this.scrollTop,
      clientHeight: this.clientHeight
    };
  }

  public findElements() {
    if(!this.query) return [];

    const {container} = this;
    const containerRect = this.measureContainer();
    const bubbles = Array.from(container.querySelectorAll(this.query)) as HTMLElement[];
    const elements: ScrollSaver['elements'] = [];
    for(const bubble of bubbles) {
      const elementRect = this.measure(bubble);
      const visible = this.inLayout ?
        elementRect.bottom > containerRect.top && elementRect.top < containerRect.bottom :
        !!getVisibleRect(bubble, container, undefined, elementRect as DOMRect, containerRect as DOMRect);
      if(visible) {
        elements.push({element: bubble, rect: elementRect});
      } else if(elements.length) {
        break;
      }
    }

    if(!elements.length) {
      const bubble = bubbles[0];
      if(bubble) {
        elements.push({element: bubble, rect: this.measure(bubble)});
      }
    }

    return elements;
  }

  public replaceSaved(from: HTMLElement, to: HTMLElement) {
    if(!this.elements) {
      return;
    }

    const idx = this.elements.findIndex(({element}) => from === element);
    if(idx !== -1) {
      this.elements[idx].element = to;
    }
  }

  public findAndSetElements() {
    this.elements = this.findElements();
  }

  public saveElement(element: HTMLElement, edge: Edge) {
    this.elements = [{element, rect: this.measure(element)}];
    this.edge = edge;
    this._save();
  }

  public save() {
    this.edge = undefined;
    this.findAndSetElements();
    this._save();
  }

  public _save() {
    const {scrollTop, scrollHeight, clientHeight} = this.container;

    this.scrollHeight = scrollHeight;
    this.scrollTop = scrollTop;
    this.clientHeight = clientHeight;
    this.scrollHeightMinusTop = this.reverse ? scrollHeight - scrollTop : scrollTop;
    this.scrolledToEnd = scrollHeight - Math.ceil(scrollTop + clientHeight) <= 1;
  }

  private onRestore(useReflow?: boolean) {
    this.scrollable.onSizeChange();
  }

  private setScrollTop(newScrollTop: number, useReflow?: boolean) {
    // * a write that moves nothing (before the start, where a short list standing at its bottom cannot go) is not made:
    // * it brings no scroll event, and the one a silent write waits to ignore would be the next real one
    newScrollTop = Math.max(0, newScrollTop);
    if(newScrollTop === this.scrollable.scrollPosition) {
      this.scrollTop = newScrollTop;
      this.onRestore(useReflow);
      return;
    }

    this.scrollable.setScrollPositionSilently(this.scrollTop = newScrollTop);

    if(IS_SAFARI) {
      fastRaf(() => {
        if(this.scrollTop === newScrollTop) {
          this.scrollable.setScrollPositionSilently(this.scrollTop = newScrollTop);
        }
      });
    }

    this.onRestore(useReflow);
  }

  private getAnchor() {
    return this.elements[this.reverse ? 0 : this.elements.length - 1];
  }

  public restore(useReflow?: boolean) {
    const {scrollPosition: scrollTop, scrollSize: scrollHeight} = this.scrollable;
    this.scrollHeight = scrollHeight;

    if(!this.elements.length && this.query) {
      this.setScrollTop(this.reverse ? scrollHeight : 0, useReflow);
      return;
    }

    let anchor: ScrollSaver['elements'][0];
    anchor = this.getAnchor();

    if(!anchor?.element?.parentElement) {
      this.edge = undefined;
      this.findAndSetElements();
      anchor = this.getAnchor();

      if(!anchor) {
        this._restore(useReflow);
        return;
      }
    }

    const {element, rect} = anchor;
    const newRect = this.measure(element);
    const containerRect = this.measureContainer();
    const isOverflowingTop = rect.top < containerRect.top;
    const isOverflowingBottom = rect.bottom > containerRect.bottom;
    let positionKey: Edge = this.edge ?? (this.reverse ? 'top' : 'bottom');
    if(
      !this.edge && (
        this.reverse ?
          isOverflowingTop && !isOverflowingBottom :
          isOverflowingBottom && !isOverflowingTop
      )
    ) {
      positionKey = this.reverse ? 'bottom' : 'top';
    }
    const newPosition = newRect[positionKey];
    let position = rect[positionKey];
    const modifiedHeight = rect.height - newRect.height;
    if(!this.edge && isOverflowingTop && isOverflowingBottom && modifiedHeight > 0) {
      position = containerRect[positionKey];
    }
    if(
      newPosition === position &&
      !this.scrolledToEnd
    ) {
      return;
    }

    const posDiff = newPosition - position;
    const diff = posDiff;
    if(!Math.abs(diff)) {
      return;
    }
    this.setScrollTop(scrollTop + diff, useReflow);
  }

  public _restore(useReflow?: boolean) {
    const {scrollHeightMinusTop: previousScrollHeightMinusTop, scrollable} = this;
    const scrollHeight = this.scrollHeight;

    const newScrollTop = this.reverse ? scrollHeight - previousScrollHeightMinusTop : previousScrollHeightMinusTop;

    this.setScrollTop(newScrollTop, useReflow);
  }
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.ScrollSaver = ScrollSaver);
