import {ScrollableBase} from '@components/scrollable';
import SwipeHandler, {getEvent} from '@components/swipeHandler';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import rootScope from '@lib/rootScope';
import liteMode from '@helpers/liteMode';
import {Middleware} from '@helpers/middleware';
import clamp from '@helpers/number/clamp';
import safeAssign from '@helpers/object/safeAssign';
import {STANDARD_TRANSITION_IN_TIME} from '@helpers/standardTransition';
import {bindActiveWindowListener, getOverlayRoot, onBeforeAppWindowChange} from '@helpers/appWindow';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import swallowNextClick from '@helpers/dom/swallowNextClick';
import cancelEvent from '@helpers/dom/cancelEvent';
import contextMenuController from '@helpers/contextMenuController';
import appNavigationController, {NavigationItem, USE_NAVIGATION_API} from '@components/appNavigationController';
import getSortableRun, {isSortableElement} from '@helpers/dom/sortableRun';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import whichChild from '@helpers/dom/whichChild';
import isPointInBox from '@helpers/dom/isPointInBox';

/**
 * How far the pointer travels before a press on an element that also does something on a press
 * (opens a chat, a story, an album) becomes a drag: the usual few pixels of slack, so that an
 * ordinary click never lifts it. The element is then taken at the pointer, so the slack is neither
 * waited out nor jumped over.
 */
export const DRAG_SLACK = 8;

// * the touch of a list of them with the identifier given: the finger a drag goes with
function findTouch(touches: TouchList, identifier: number) {
  return Array.from(touches).find((touch) => touch.identifier === identifier);
}

/**
 * The `threshold` of a list of such elements. On touch the drag starts from a long press instead
 * (`SwipeHandler`'s `withDelay`), which has already said what it is, so the element is picked up
 * right away.
 */
export const PRESSABLE_DRAG_THRESHOLD = IS_TOUCH_SUPPORTED ? 0 : DRAG_SLACK;

// * cells: how far inside the scrollable's edge the pointer scrolls it on
const CELLS_EDGE_BAND = 32;

// * before the touch reaches the element, whose swipe would take the second finger as the start of a pinch
const SECOND_TOUCH_OPTIONS: AddEventListenerOptions = {capture: true, passive: true};

/**
 * What the moved element ended up doing, in terms of the run of sortable siblings it was
 * dragged inside of (see `getSortableRun`) rather than of the list's DOM children. A list
 * whose order lives in a model - not in the DOM - reorders that model from here.
 */
export type SortableSortContext = {
  element: HTMLElement,
  /** the contiguous run of sortable elements the drag was confined to, in visual order */
  items: HTMLElement[],
  /** `element`'s index in `items` before the drag */
  from: number,
  /** where it has to end up in `items` */
  to: number,
  /** `cells`: where the element was when it was dropped, for the owner to take it from there to its new place */
  rect?: DOMRect
};

/** Worn, in a list of `cells`, by the cell the dragged one is held over: the one whose place it takes */
export const SORTABLE_TARGET_CLASS_NAME = 'is-sortable-target';

/**
 * Where an element dragged `yDiff` off its place in a run stands: how far it may go either way,
 * and which of its siblings it has passed - each one once it is half-way past it. Off the heights
 * of the run's elements, top to bottom, which do not have to be equal: a chat with folder tags is
 * a line taller than one without.
 */
export function getSortableDragStep(heights: number[], idx: number, yDiff: number) {
  let minY = 0, maxY = 0;
  for(let i = 0; i < idx; ++i) minY -= heights[i];
  for(let i = idx + 1; i < heights.length; ++i) maxY += heights[i];

  yDiff = clamp(yDiff, minY, maxY);
  const direction = yDiff >= 0 ? 1 : -1;
  const distance = Math.abs(yDiff);
  let count = 0, passedHeight = 0;
  for(let i = idx + direction; i >= 0 && i < heights.length; i += direction) {
    if(distance < passedHeight + heights[i] / 2) {
      break;
    }

    passedHeight += heights[i];
    ++count;
  }

  return {minY, maxY, yDiff, count, passedHeight};
}

/**
 * How a list is laid out, and so which way its elements are dragged: a column (`y`), a line that
 * runs along the text (`x`: it follows the document's direction, the first element at the inline
 * start), a grid of equal cells that wraps (`grid`), where an element goes anywhere in its run, or
 * cells of any sizes that their owner lays out by their order (`cells`: an album, whose every cell
 * changes with it). There a cell is held over the one whose place it takes, which is marked
 * (`SORTABLE_TARGET_CLASS_NAME`) while the rest stand still, and once dropped it is the owner that
 * lays the run out anew, from the place it was dropped at (`SortableSortContext.rect`).
 */
export type SortableAxis = 'y' | 'x' | 'grid' | 'cells';

type SortableSlot = {left: number, top: number, width: number, height: number};

/**
 * The slot `offset` puts nearest, by the sides it measures along: the first of the nearest ones, of those `isCandidate`
 * lets be one (-1 for none)
 */
function getNearestSlot(
  slots: SortableSlot[],
  offset: (slot: SortableSlot) => {x: number, y: number},
  isCandidate?: (slot: SortableSlot) => boolean
) {
  let target = isCandidate ? -1 : 0, nearest = Infinity;
  slots.forEach((slot, idx) => {
    if(isCandidate && !isCandidate(slot)) {
      return;
    }

    const {x, y} = offset(slot);
    const distance = x * x + y * y;
    if(distance < nearest) {
      nearest = distance;
      target = idx;
    }
  });

  return target;
}

/**
 * Where an element dragged over a grid of equal cells lands: the cell nearest to its middle. The
 * cells are where they stood when it was picked up, its middle is where it is now, in the same terms.
 */
export function getSortableGridTarget(slots: SortableSlot[], center: {x: number, y: number}) {
  return getNearestSlot(slots, (slot) => ({
    x: slot.left + slot.width / 2 - center.x,
    y: slot.top + slot.height / 2 - center.y
  }));
}

/**
 * The cell of `cells` a point is over, in the same terms as their rects: the one it is in, else - in
 * a gap between two, or off the run's side - the nearest to it. Only of those `isSeen` says can be seen, when given:
 * -1 for none of them.
 */
export function getSortableCellTarget(
  slots: SortableSlot[],
  point: {x: number, y: number},
  isSeen?: (slot: SortableSlot) => boolean
) {
  // * nor one drawn at no size (an album's cell its layout gives none): no mark of the place shows on it
  const isCandidate = (slot: SortableSlot) => slot.width > 0 && slot.height > 0 && (!isSeen || isSeen(slot));
  // * a point in two cells (an album's layout can lay one over another) is in the one seen there, drawn over the other:
  // * the later of them
  for(let idx = slots.length - 1; idx >= 0; --idx) {
    const slot = slots[idx];
    if(isCandidate(slot) && isPointInBox(point.x, point.y, slot)) {
      return idx;
    }
  }

  return getNearestSlot(slots, (slot) => ({
    x: Math.max(slot.left - point.x, 0, point.x - slot.left - slot.width),
    y: Math.max(slot.top - point.y, 0, point.y - slot.top - slot.height)
  }), isCandidate);
}

/**
 * The cell the element at `idx` of a grid stands in while the one at `from` is held over `to`: the
 * ones in between step a cell towards the place it left.
 */
export function getSortableGridSlot(idx: number, from: number, to: number) {
  if(idx === from) return to;
  if(from < to && idx > from && idx <= to) return idx - 1;
  if(to < from && idx >= to && idx < from) return idx + 1;
  return idx;
}

export default class Sortable {
  private element: HTMLElement;
  private elementRect: DOMRect;
  private scrollableRect: DOMRect;
  private minY: number;
  private maxY: number;
  private siblings: HTMLElement[];
  private items: HTMLElement[];
  private moveDirection: number;
  /** how tall the siblings the element has passed are together: where it lands, when dropped */
  private passedHeight: number;
  private pickedUp: boolean;
  private pickUpX: number;
  private pickUpY: number;
  private swipeHandler: SwipeHandler;
  private startScrollPos: number;
  private addScrollPos: number;
  /** x: 1 where the line runs left to right, -1 where it runs right to left */
  private inlineSign: number;
  /** x: the space between two elements of the line */
  private gap: number;
  /** grid: the cells of the run where they stood at the pick up, and the element's own and target ones */
  private slots: SortableSlot[];
  private from: number;
  private to: number;
  /** the gesture under way was dropped (`cancel`): it ends where it began */
  private cancelled: boolean;
  /** the element is let go of, and settles in its place */
  private released: boolean;
  /** where the pointer is, in the window: of cells, the one it is over says where the held one goes */
  private pointerX: number;
  private pointerY: number;
  /** where the pointer was at the pick up, till it has moved from there (`edgeScrollOnMove`) */
  private edgeScrollFrom: {x: number, y: number};
  /** cells: the one marked as the place the dragged one takes */
  private target: HTMLElement;
  /** what tells a direction changed under a drag along the line or over a grid */
  private directionObserver: MutationObserver;
  /** what Escape, and a phone's back, end first while an element is held: the drag, where it began */
  private navigationItem: NavigationItem;
  /** the identifier of the touch the drag goes with */
  private touchId: number;
  /** along a line: how far the element was last taken towards its end, before the run's ends held it */
  private lineDiff: number;
  /** over a grid or cells: where the element was last taken to, from its place */
  private gridDiff: [number, number];
  /** cells: what else of the list's stands among them (neither a cell nor holding one), where it stood at the pick up */
  private foreignRects: SortableSlot[];
  /** along a line whose run stays: its elements' sizes, taken at the pick up */
  private lineSizes: number[];
  private staticRun: boolean;
  private edgeScrollOnMove: boolean;
  /** the end of the gesture under way, settling included */
  private resetting: Promise<void>;
  /** touch: counts the cancels, and the one the last press came after */
  private pressGeneration = 0;
  private pressedIn: number;

  private list: HTMLElement;
  private middleware: Middleware;
  private onSort: (prevIdx: number, newIdx: number, context: SortableSortContext) => void;
  private onDrop: (context: SortableSortContext) => void;
  private onEnd: () => void;
  /** scrolled along the list's axis (down the page for a grid) while an element is dragged to its edge */
  private scrollable: Pick<ScrollableBase, 'container'>;
  private axis: SortableAxis;
  private threshold: number;
  private moveInDom: boolean;
  private sortableClassName: string;
  private itemSelector: string;
  private ignoreSelector: string;
  private enabled: () => boolean;
  private onPickUp: (element: HTMLElement) => void;

  constructor(options: {
    list: HTMLElement,
    middleware: Middleware,
    onSort: Sortable['onSort'],
    scrollable?: Sortable['scrollable'],
    /**
     * How far the pointer has to travel before the element is picked up - the slack that keeps a
     * click with a shaky hand from lifting a row that also opens something on release. Lists whose
     * rows do nothing on a press need none of it (the default). The element is taken at the pointer
     * rather than at where the press began, so the slack costs no jump.
     */
    threshold?: Sortable['threshold'],
    /**
     * Whether to move the element among its siblings once the drag ends. Leave it off when the
     * list renders its own order from a model: the reorder then belongs to that model, and a DOM
     * move would either be reverted by the next render or fight it.
     */
    moveInDom?: Sortable['moveInDom'],
    /**
     * When set, only children carrying this class can be dragged, and a run ends where it stops.
     * `cant-sort` says "not this one" in a list that is sortable throughout; this is the other way
     * round - for a list where only a part of the rows is (a chat list's pinned block).
     */
    sortableClassName?: Sortable['sortableClassName'],
    /**
     * When set, the elements matching it anywhere in the list are the sortable ones, rather than its
     * children, and all of them are one run, in the document's order: cells spread over several
     * containers of their owner's (the albums of what is about to be sent).
     */
    itemSelector?: Sortable['itemSelector'],
    /** What in an element takes the press itself and moves with it (a seek bar): a press there takes nothing up */
    ignoreSelector?: Sortable['ignoreSelector'],
    /**
     * Asked at the start of every gesture. A list that is sortable only part of the time - while a
     * mode is on, while something is selected - answers from that state instead of being attached
     * and detached with it.
     */
    enabled?: Sortable['enabled'],
    /** When an element is taken up: what stands over it while it is not held (a hover toolbar) goes */
    onPickUp?: Sortable['onPickUp'],
    /**
     * When an element is let go of in another place, before it settles there (`onSort` follows once it has): a model
     * that can be read meanwhile (what is about to be sent) takes the new order at once
     */
    onDrop?: Sortable['onDrop'],
    /** When an element taken up has settled, let go anywhere or nowhere (before `onSort`, for one moved) */
    onEnd?: Sortable['onEnd'],
    /**
     * Along a line: the run stays as it was at the pick up (nothing mounts or drops rows under the drag), so it is
     * measured once rather than on every move
     */
    staticRun?: boolean,
    /**
     * An element taken up with no travel (a long press) scrolls the scrollable at its edge only once the pointer has
     * moved: held still, it would have the list scrolled under it, and be let go where it was not taken
     */
    edgeScrollOnMove?: boolean,
    /** `y` unless told otherwise */
    axis?: Sortable['axis']
  }) {
    this.threshold = 0;
    this.moveInDom = true;
    this.axis = 'y';
    safeAssign(this, options);

    // * a list made anew under an element still held lets it go nowhere: before the swipe's own teardown, which
    // * ends the gesture as a release would. One let go already keeps its place. And a hold still to take one up
    // * takes none
    this.middleware.onDestroy(() => {
      if(this.pickedUp && !this.released) {
        this.cancel();
      }

      ++this.pressGeneration;
    });

    // * a press becomes a drag later than it is made - a touch hold when it is up (attachContextMenuListener), a mouse's
    // * at its first move or a while after: which press it is of, for a cancel meanwhile to be told from a press made
    // * after it. The window left meanwhile is one too: its button can have been let go of elsewhere
    const pressEvent = IS_TOUCH_SUPPORTED ? 'touchstart' : 'mousedown';
    const onPress = () => this.pressedIn = this.pressGeneration;
    this.list.addEventListener(pressEvent, onPress, {passive: true});
    this.middleware.onDestroy(() => this.list.removeEventListener(pressEvent, onPress));
    // * which ends a press still waiting to become a drag, too: the swipe would go on taking that press as down, and the
    // * next one (on another element) as no new one
    this.middleware.onDestroy(bindActiveWindowListener((win) => win, 'blur', () => this.cancel()));
    if(IS_TOUCH_SUPPORTED) {
      this.middleware.onDestroy(bindActiveWindowListener((win) => win.document, 'touchstart', this.onSecondTouch, SECOND_TOUCH_OPTIONS));
    }

    // * so does the app moving to another window (Document PiP, and back) under a press - one not taken up yet too:
    // * the swipe waits for its end in the window it began in
    this.middleware.onDestroy(onBeforeAppWindowChange(() => {
      if(!this.released) {
        this.cancel();
      }
    }));

    this.swipeHandler = new SwipeHandler({
      element: this.list,
      onSwipe: this.onSwipe,
      verifyTouchTarget: this.verifyTouchTarget,
      onStart: this.onStart,
      onReset: (e) => {
        const resetting = this.resetting = this.onReset(e).finally(() => {
          if(this.resetting === resetting) this.resetting = undefined;
        });
      },
      // * the window's the list is in when the drag begins: a popup's can go to Document PiP and back meanwhile
      setCursorTo: getOverlayRoot,
      middleware: this.middleware,
      withDelay: true
    });
  }

  private onSwipe = (xDiff: number, yDiff: number, e: Parameters<typeof getEvent>[0]) => {
    // * a mouse moved with no button held: the release went to another window, one switched to as the button was held
    // * (before the drag began too, while a press waits to be one), and what is held ends where it began
    if((e as MouseEvent).type === 'mousemove' && (e as MouseEvent).buttons === 0) {
      this.cancelled = true;
      return true;
    }

    // * nor is one of two fingers a drag: the second can have come down away from the list before the pick up, where
    // * neither the hold nor onSecondTouch sees it
    if('touches' in e && e.touches.length > 1) {
      this.cancelled = true;
      return true;
    }

    if('touches' in e) {
      this.touchId ??= (e.touches[0] as Touch)?.identifier;
    }

    // * a scroll under the drag moves it with the pointer where it last was (`SwipeHandler.add`)
    const {clientX, clientY} = getEvent(e);
    this.pointerX = clientX;
    this.pointerY = clientY;

    if(!this.pickedUp) {
      // * a press from before a cancel takes nothing up
      if(this.pressedIn !== this.pressGeneration) {
        this.cancelled = true;
        return true;
      }

      const travel = this.axis === 'y' ? Math.abs(yDiff) :
        this.axis === 'x' ? Math.abs(xDiff) :
        Math.max(Math.abs(xDiff), Math.abs(yDiff));
      if(travel < this.threshold) {
        return;
      }

      // * asked again as it is taken up: what the list's owner allows can have changed since the press (rows set moving)
      if(this.enabled?.() === false) {
        this.cancelled = true;
        return true;
      }

      this.pickUp();
      // * the element is taken up the threshold's way short of the pointer and follows it from there: handing it the
      // * whole travel would snap it forward by everything the threshold ate. What a quick move went beyond is the drag's
      const scale = travel ? Math.min(1, this.threshold / travel) : 0;
      this.pickUpX = xDiff * scale;
      this.pickUpY = yDiff * scale;
    }

    if(this.edgeScrollFrom && Math.max(
      Math.abs(clientX - this.edgeScrollFrom.x),
      Math.abs(clientY - this.edgeScrollFrom.y)
    ) >= DRAG_SLACK) {
      this.edgeScrollFrom = undefined;
    }

    xDiff -= this.pickUpX;
    yDiff -= this.pickUpY;

    if(this.axis === 'grid' || this.axis === 'cells') {
      this.moveInGrid(xDiff, yDiff);
    } else {
      // * along a line, what counts is how far the element went towards its end
      this.moveInLine(this.axis === 'x' ? xDiff * this.inlineSign : yDiff);
    }
  };

  /** The element's shift by `diff` along the line, towards its end, as a transform */
  private translateInLine(diff: number) {
    return this.axis === 'x' ? `translateX(${diff * this.inlineSign}px)` : `translateY(${diff}px)`;
  }

  private moveInLine(diff: number, edgeScroll = true) {
    this.lineDiff = diff;
    // * the run is re-read on every move: a virtualized list mounts and drops rows underneath
    // * the drag, and one of them can be the element itself. One told its run stays (`staticRun`) is read at the pick up
    if(!this.lineSizes) {
      this.items = this.getRun(this.element);
    }

    const idx = this.items.indexOf(this.element);
    if(idx === -1) {
      this.swipeHandler.reset();
      return;
    }

    // * the drag is confined to the run, so a row can never be dragged out of it (past a
    // * `cant-sort` sibling, or out of the pinned block of a chat list) - and the reach is
    // * re-derived with the run, since it grows and shrinks under a virtualized list. It is
    // * counted off the rows' own sizes rather than their rects: the siblings carry the drag's
    // * own transforms by now, so their rects no longer say where the run is
    const isX = this.axis === 'x';
    const sizes = this.lineSizes || this.getLineSizes();
    const step = getSortableDragStep(sizes, idx, diff);
    this.minY = step.minY;
    this.maxY = step.maxY;

    diff = step.yDiff;
    // * before the writes: a scroll lays the page out at once, which they would have to be laid out for
    if(edgeScroll) {
      const shift = diff * (isX ? this.inlineSign : 1);
      this.scrollToEdge(isX ? shift : 0, isX ? 0 : shift);
    }

    this.element.style.transform = this.translateInLine(diff);
    const toEnd = diff >= 0;
    this.moveDirection = toEnd ? 1 : -1;
    this.passedHeight = step.passedHeight;
    const count = step.count;
    const lastSiblings = this.siblings;
    this.siblings = toEnd ?
      this.items.slice(idx + 1, idx + 1 + count) :
      this.items.slice(idx - count, idx);

    (lastSiblings || []).forEach((sibling) => {
      if(!this.siblings.includes(sibling)) {
        sibling.style.transform = '';
      }
    });

    const elementSize = isX ? this.elementRect.width + this.gap : this.elementRect.height;
    this.siblings.forEach((sibling) => {
      sibling.style.transform = this.translateInLine(elementSize * (toEnd ? -1 : 1));
    });
  }

  private moveInGrid(xDiff: number, yDiff: number) {
    if(!this.element.isConnected) {
      this.swipeHandler.reset();
      return;
    }

    // * a page loaded under the drag adds cells at the end of the run: they take part from here on, measured
    // * where they would have stood at the pick up. A run that changed any other way - shorter, or in
    // * another order - is no longer the one the drag began on. Cells of any sizes load no pages: their run is the
    // * one taken at the pick up (its owner ends the drag before it lays them out anew)
    if(this.axis === 'grid') {
      const run = this.getRun(this.element);
      if(run.length < this.items.length || this.items.some((item, idx) => run[idx] !== item)) {
        this.cancel();
        return;
      }

      for(const item of run.slice(this.items.length)) {
        const rect = item.getBoundingClientRect();
        this.slots.push({left: rect.left, top: rect.top + this.addScrollPos, width: rect.width, height: rect.height});
        this.items.push(item);
      }
    }

    // * before the writes: a scroll lays the page out at once, which they would have to be laid out for
    this.scrollToEdge(xDiff, yDiff);

    const {from, slots} = this;
    const slot = slots[from];
    const isCells = this.axis === 'cells';
    // * before the writes too: the cells' place is told by what is under the pointer
    const to = isCells ?
      this.getCellTarget() :
      getSortableGridTarget(slots, {
        x: slot.left + slot.width / 2 + xDiff,
        y: slot.top + slot.height / 2 + yDiff
      });

    // * a cell is free to go anywhere in the run, so it simply follows the pointer, and the cells
    // * it is held over step aside towards the place it left - or, of any sizes, the one is marked
    this.element.style.transform = `translate(${xDiff}px, ${yDiff}px)`;
    this.gridDiff = [xDiff, yDiff];

    if(to !== this.to) {
      this.to = to;
      if(isCells) {
        this.markTarget(to === from ? undefined : this.items[to]);
      } else {
        this.items.forEach((item, idx) => {
          if(item === this.element) {
            return;
          }

          const target = slots[getSortableGridSlot(idx, from, to)];
          const x = target.left - slots[idx].left;
          const y = target.top - slots[idx].top;
          item.style.transform = x || y ? `translate(${x}px, ${y}px)` : '';
        });
      }
    }
  }

  /**
   * Scrolls on a little while the element, shifted by `x` and `y` from its place, reaches over an
   * edge of the scrollable - along the line for a line, down the page for a grid. Physical
   * coordinates throughout: the rects are, and `scrollLeft` moves the view right in either direction.
   */
  private scrollToEdge(x: number, y: number) {
    // * nor before the pointer has moved (`edgeScrollOnMove`)
    if(!this.scrollableRect || this.edgeScrollFrom) {
      return;
    }

    const isX = this.axis === 'x';
    let start: number, end: number;
    if(this.axis === 'cells') {
      // * a cell can be taller than the scrollable, over both of its edges: what is to be shown is where the pointer is -
      // * in a band inside the edge, as a pointer out of the scrollable is over no cell to let go on. A third of a
      // * scrollable too short for the bands at most: each way can be scrolled, with a place between that scrolls none
      const band = Math.min(CELLS_EDGE_BAND, this.scrollableRect.height / 3);
      start = this.pointerY - band;
      end = this.pointerY + band;
    } else {
      start = (isX ? this.elementRect.left + x : this.elementRect.top + y) - this.addScrollPos;
      end = start + (isX ? this.elementRect.width : this.elementRect.height);
    }

    // * cells: not from out of the scrollable, where the pointer is over no cell (round the caption, the header)
    if(this.axis === 'cells' && !isPointInBox(this.pointerX, this.pointerY, this.scrollableRect)) {
      return;
    }

    let change: number;
    if(end >= (isX ? this.scrollableRect.right : this.scrollableRect.bottom)) {
      change = 2;
    } else if(start <= (isX ? this.scrollableRect.left : this.scrollableRect.top)) {
      change = -2;
    }

    // * on from where it is, which a wheel may have taken further than the scroll events have told yet: not read back
    // * after the drag's writes (a layout each step)
    if(change) {
      this.scrollable.container.scrollBy({[isX ? 'left' : 'top']: change, behavior: 'instant'});
    }
  }

  /**
   * cells: the place the held one goes, of any sizes: the cell the pointer is over, which a large cell held by its
   * corner may not have its middle over, or its own. The cells are where they stood at the pick up, before what has
   * been scrolled since, and only a cell that can be seen in the scrollable takes a drop: one scrolled out of it does
   * not show it
   */
  private getCellTarget() {
    const viewport = this.scrollableRect;
    // * a pointer out of the scrollable (over a caption, a header) is over no cell: the nearest one is not where it goes
    if(viewport && !isPointInBox(this.pointerX, this.pointerY, viewport)) {
      return this.from;
    }

    // * nor is one over something else of the list's, which is neither a cell nor what holds them (a file's row among
    // * the media): the nearest cell is for a gap between cells, or off their side. Where those stood at the pick up,
    // * as the cells: nothing is read on a move
    const y = this.pointerY + this.addScrollPos;
    if(this.foreignRects?.some((rect) => isPointInBox(this.pointerX, y, rect))) {
      return this.from;
    }

    const isSeen = viewport && ((cell: SortableSlot) => {
      const top = cell.top - this.addScrollPos;
      return top < viewport.bottom && top + cell.height > viewport.top &&
        cell.left < viewport.right && cell.left + cell.width > viewport.left;
    });
    const cell = getSortableCellTarget(this.slots, {x: this.pointerX, y: this.pointerY + this.addScrollPos}, isSeen);
    return cell === -1 ? this.from : cell;
  }

  private markTarget(target: HTMLElement) {
    this.target?.classList.remove(SORTABLE_TARGET_CLASS_NAME);
    target?.classList.add(SORTABLE_TARGET_CLASS_NAME);
    this.target = target;
  }

  private getRun(element: HTMLElement) {
    if(!this.itemSelector) {
      return getSortableRun(element, this.sortableClassName);
    }

    const items = Array.from(this.list.querySelectorAll<HTMLElement>(this.itemSelector));
    return items.filter((item) => isSortableElement(item, this.sortableClassName));
  }

  private verifyTouchTarget = (e: {
    target: EventTarget,
    type?: string,
    isTrusted?: boolean,
    touches?: ArrayLike<unknown>,
    changedTouches?: ArrayLike<Touch>
  }) => {
    // * the finger the drag goes with, where the press tells it (a hold timed from a touch); else its first move does
    this.touchId = e.changedTouches?.[0]?.identifier;

    if(this.ignoreSelector && (e.target as Element).closest?.(this.ignoreSelector)) {
      return false;
    }

    // * a context menu the keyboard asked for (attachContextMenuListener makes one up) is no long press: a drag begun
    // * by it would wait for a touch to end it
    if(e.type === 'contextmenu' && !e.isTrusted) {
      return false;
    }

    // * nor is a touch made beside another one: the swipe ends with whichever finger lifts first (onSecondTouch)
    if(e.touches && e.touches.length > 1) {
      return false;
    }

    // * nor a hold whose press came before a cancel (the list laid out anew, taken down, its window changed): what is
    // * under the finger then is not what it was put down on
    if(IS_TOUCH_SUPPORTED && (this.pressedIn !== this.pressGeneration || !this.list.isConnected)) {
      return false;
    }

    if(this.list.classList.contains('is-reordering') || this.enabled?.() === false) {
      return false;
    }

    this.element = this.getSortableTarget(e.target as HTMLElement);
    if(!this.element) {
      return false;
    }

    // nothing to reorder within a run of one
    return this.getRun(this.element).length > 1;
  };

  /** The scrollable's offset along the list's axis, physical: what the element's layout moves by */
  private getScrollPos() {
    const container = this.scrollable.container;
    return this.axis === 'x' ? container.scrollLeft : container.scrollTop;
  }

  private onScroll = () => {
    const diff = this.addScrollPos = this.getScrollPos() - this.startScrollPos;
    const isX = this.axis === 'x';
    this.swipeHandler.add(isX ? diff : 0, isX ? 0 : diff);
  };

  private onStart = () => {
    this.pickedUp = false;
    this.siblings = undefined;
    this.cancelled = false;
    this.released = false;
    // * a touch the browser takes away (a system gesture, a scroll) ends the drag where it began: the swipe waits
    // * for a touch's end only, and the next one's, a tap anywhere, would let it go where it was left
    if(IS_TOUCH_SUPPORTED) {
      this.list.ownerDocument.addEventListener('touchcancel', this.onGestureLost);
    }

    // * so does a menu opened meanwhile (from the keyboard too): the release is for it, and the swipes stop while it is
    // * open. A window left and a second finger down end it as well, and a press still to become one (the constructor)
    contextMenuController.addEventListener('toggle', this.onMenuToggle);
  };

  private onGestureLost = () => {
    this.cancel();
  };

  private onMenuToggle = (visible: boolean) => {
    if(visible) {
      this.cancel();
    }
  };

  // * a second finger down ends the drag where it began too, and a hold still to become one: the swipe ends with the
  // * first finger to lift, which need not be the one holding the element, and a hold sees only the touch it began with
  private onSecondTouch = (e: TouchEvent) => {
    if(e.touches.length > 1) {
      this.cancel();
    }
  };

  /**
   * Drops the gesture under way, if there is one: what it moved goes back to its place and nothing is
   * sorted - for a list whose mode ends while an element is held
   */
  public cancel(): Promise<void> {
    // * a hold still to take one up takes none either
    ++this.pressGeneration;
    if(this.element && !this.released) {
      this.cancelled = true;
      this.swipeHandler.reset();
    }

    // * till what was held (or let go of just before) has settled in its place
    return this.resetting || Promise.resolve();
  }

  /**
   * The lift of the touch that held the element, after the drag was ended with it still down, makes no click: till that
   * touch ends, or another begins (one whose end it would take), or the browser takes the touch away
   */
  private guardRelease() {
    const doc = this.list.ownerDocument;
    const touchId = this.touchId;
    const remove = () => {
      doc.removeEventListener('touchend', onEnd, true);
      doc.removeEventListener('touchstart', remove, true);
      doc.removeEventListener('touchcancel', remove, true);
    };
    const onEnd = (e: TouchEvent) => {
      if(touchId !== undefined && !findTouch(e.changedTouches, touchId)) {
        return;
      }

      if(e.cancelable) e.preventDefault();
      remove();
    };
    doc.addEventListener('touchend', onEnd, {capture: true, passive: false});
    doc.addEventListener('touchstart', remove, true);
    doc.addEventListener('touchcancel', remove, true);
  }

  // * along a line: each element's size and the space after it, its rows' own (their rects carry the drag's transforms)
  private getLineSizes() {
    const isX = this.axis === 'x';
    return this.items.map((item) => isX ? item.offsetWidth + this.gap : item.offsetHeight);
  }

  /**
   * cells: what the list holds besides the cells and what holds them - a file's row among the media, say - that a
   * pointer can be over: what takes no pointer (a label over an album) is passed through to the cell under it
   */
  private getForeignRects() {
    const rects: SortableSlot[] = [];
    const cells = new Set<Element>(this.items);
    const holders = new Set<Element>();
    this.items.forEach((item) => {
      for(let element = item.parentElement; element && element !== this.list && !holders.has(element); element = element.parentElement) {
        holders.add(element);
      }
    });

    const visit = (parent: Element) => {
      for(const child of Array.from(parent.children) as HTMLElement[]) {
        if(cells.has(child)) {
          continue;
        }

        if(holders.has(child)) {
          visit(child);
          continue;
        }

        const rect = child.getBoundingClientRect();
        if(rect.width && rect.height && getComputedStyle(child).pointerEvents !== 'none') {
          rects.push({left: rect.left, top: rect.top, width: rect.width, height: rect.height});
        }
      }
    };

    visit(this.list);
    return rects;
  }

  /** The visual half of the start, deferred until the pointer has travelled `threshold` */
  private pickUp() {
    this.pickedUp = true;
    // * one taken up by a move has moved already
    this.edgeScrollFrom = this.edgeScrollOnMove && !this.threshold ? {x: this.pointerX, y: this.pointerY} : undefined;
    this.list.classList.add('is-reordering');
    this.element.classList.add('is-dragging', 'no-transition');
    this.swipeHandler.setCursor('grabbing');
    this.elementRect = this.element.getBoundingClientRect();
    this.addScrollPos = 0;

    if(this.axis === 'x') {
      const style = getComputedStyle(this.list);
      this.inlineSign = style.direction === 'rtl' ? -1 : 1;
      this.gap = parseFloat(style.columnGap) || 0;
    }

    if((this.axis === 'x' || this.axis === 'y') && this.staticRun) {
      // * a run that stays as it is under the drag is measured once, here, not on every move: a window resized meanwhile
      // * lays it out anew, which ends the drag
      this.items = this.getRun(this.element);
      this.lineSizes = this.getLineSizes();
      this.list.ownerDocument.defaultView?.addEventListener('resize', this.onWindowResize);
    } else if(this.axis === 'grid' || this.axis === 'cells') {
      // * the run is taken once, as it stands: its cells are where the element can land
      this.items = this.getRun(this.element);
      this.slots = this.items.map((item) => item.getBoundingClientRect());
      this.from = this.to = this.items.indexOf(this.element);
      if(this.axis === 'cells') {
        this.foreignRects = this.getForeignRects();
      }
      this.list.ownerDocument.defaultView?.addEventListener('resize', this.onWindowResize);
    }

    // * what lies along the line stands where it stood at the pick up, which the direction mirrors (a language
    // * applied meanwhile): a drag across it ends where it began, as on a resize
    if(this.axis !== 'y') {
      this.directionObserver ??= new MutationObserver(this.onDirectionChange);
      this.directionObserver.observe(this.list.ownerDocument.documentElement, {
        attributeFilter: ['dir'],
        attributeOldValue: true
      });
    }

    if(this.scrollable) {
      this.startScrollPos = this.getScrollPos();
      this.scrollableRect = this.scrollable.container.getBoundingClientRect();
      this.scrollable.container.addEventListener('scroll', this.onScroll);
    }

    // * Escape and a Back end the drag, where it began, before what is under it. Escape pops nothing: the item goes as
    // * the drag ends. A Back pops the drag's own entry in the history - none where the history is the legacy one, as an
    // * entry is not taken out again there at the drag's end and every drag would leave one behind. A Back there spends
    // * the entry under it, which is put back
    this.navigationItem = {
      type: 'drag',
      noHistory: !USE_NAVIGATION_API,
      noBlurOnPop: true,
      onEscape: (e) => {
        cancelEvent(e);
        this.cancel();
        return false;
      },
      onPop: () => {
        this.navigationItem = undefined;
        if(!USE_NAVIGATION_API) {
          appNavigationController.pushState();
        }

        this.cancel();
      }
    };
    appNavigationController.pushItem(this.navigationItem);

    this.onPickUp?.(this.element);
  }

  private onReset = async(e?: Event) => {
    this.list.ownerDocument.removeEventListener('touchcancel', this.onGestureLost);
    contextMenuController.removeEventListener('toggle', this.onMenuToggle);
    if(this.navigationItem) {
      appNavigationController.removeItem(this.navigationItem);
      this.navigationItem = undefined;
    }
    this.directionObserver?.disconnect();
    // * only a release is a drop: not an end without one (a menu opened meanwhile, from the keyboard too, stops every
    // * swipe), nor a touch that ends while another stays down - the swipe ends with whichever finger lifts first, one
    // * down before the pick up too, which a hold does not see on every engine (onSecondTouch)
    if(!e || (e as TouchEvent).touches?.length) {
      this.cancelled = true;
    }

    // * nor the end of another touch than the one the drag goes with: that one's can have been lost (what it touched
    // * taken out of the document), and a later tap's is none of the drag's
    if(
      e && 'changedTouches' in e && this.touchId !== undefined &&
      !findTouch((e as TouchEvent).changedTouches, this.touchId)
    ) {
      this.cancelled = true;
    }

    if(!this.pickedUp) {
      this.clearState();
      return;
    }

    // * a touch that held an element is no tap: its lift makes no click on what it was put down on (a row's Delete). One
    // * still down as the drag is ended otherwise (a second finger, a menu) is kept from making one as it lifts
    if(e && 'changedTouches' in e) {
      if(e.cancelable) e.preventDefault();
    } else if(IS_TOUCH_SUPPORTED) {
      this.guardRelease();
    }

    this.released = true;
    const isGrid = this.axis === 'grid';
    const isCells = this.axis === 'cells';
    // * the cells are hit by where they stood at the pick up, and a line's step is counted from where the pointer was
    // * then: a scrollable moved or resized since (a caption grown under it, the popup centered anew) has them somewhere
    // * else under the pointer, and the drop ends where it began
    if(!this.cancelled && this.scrollable) {
      const rect = this.scrollable.container.getBoundingClientRect();
      const was = this.scrollableRect;
      if(
        Math.abs(rect.left - was.left) > .5 || Math.abs(rect.top - was.top) > .5 ||
        Math.abs(rect.width - was.width) > .5 || Math.abs(rect.height - was.height) > .5
      ) {
        this.cancelled = true;
      }
    }

    if(!isGrid && !this.cancelled) {
      // * where it is let go, which can be other than the last move told: the touch that lifted, or the mouse's release
      // * of a touch, the finger the drag went with: another lifted with it is no drop's place (one the drag did not see
      // * come down, away from the list). And the scroll since its last event, which a wheel can have moved on
      const point = e && ('changedTouches' in e ? findTouch((e as TouchEvent).changedTouches, this.touchId) : e as MouseEvent);
      const isX = this.axis === 'x';
      const movedX = point ? point.clientX - this.pointerX : 0;
      const movedY = point ? point.clientY - this.pointerY : 0;
      const moved = isX ? movedX : movedY;
      if(point) {
        this.pointerX = point.clientX;
        this.pointerY = point.clientY;
      }

      let scrolled = 0;
      if(this.scrollable) {
        const addScrollPos = this.getScrollPos() - this.startScrollPos;
        scrolled = addScrollPos - this.addScrollPos;
        this.addScrollPos = addScrollPos;
      }

      if(isCells) {
        this.to = this.getCellTarget();
        // * and the cell is where it was let go, which its way to its place goes from
        if((movedX || movedY || scrolled) && this.gridDiff) {
          const [x, y] = this.gridDiff;
          this.element.style.transform = `translate(${x + movedX}px, ${y + movedY + scrolled}px)`;
        }
      } else if((moved || scrolled) && this.lineDiff !== undefined && this.getRun(this.element).includes(this.element)) {
        // * along a line, the step from there: the siblings it passes, and how far
        this.moveInLine(this.lineDiff + (moved + scrolled) * (isX ? this.inlineSign : 1), false);
      }
    }

    // * the run as the release left it: the step taken there re-read it, which a virtualized list can have changed
    const items = this.items;
    const from = items.indexOf(this.element);
    // * the pick up and the first move that shifts anything are two different events, and the drag
    // * can be reset in between (the row can even be dropped from a virtualized list)
    const siblings = (isGrid ? items.filter((item) => item !== this.element) : isCells ? [] : this.siblings) || [];
    // * a cell gone from under the drag (its list made anew) is let go nowhere
    const move = this.cancelled || ((isGrid || isCells) && !this.element.isConnected) ? 0 :
      isGrid || isCells ? this.to - this.from : siblings.length && siblings.length * this.moveDirection;
    const idx = whichChild(this.element);
    const newIdx = idx + move;
    const element = this.element;
    this.markTarget(undefined);

    // * a cell that takes another's place goes there as its owner lays the run out anew, at once and from where it
    // * was dropped: nothing settles first
    const settle = !(isCells && move && from !== -1);
    const rect = settle ? undefined : element.getBoundingClientRect();
    const context: SortableSortContext = move && from !== -1 ? {element, items, from, to: from + move, rect} : undefined;

    let transform = '';
    if(move && isGrid) {
      const {slots} = this;
      const x = slots[this.to].left - slots[this.from].left;
      const y = slots[this.to].top - slots[this.from].top;
      transform = `translate(${x}px, ${y}px)`;
    } else if(move && !isCells) {
      transform = this.translateInLine(this.moveDirection * this.passedHeight);
    }

    this.element.classList.remove('no-transition');
    this.element.style.transform = transform;
    // * a dropped gesture takes the ones that made way back together with the element
    if(this.cancelled) {
      siblings.forEach((sibling) => sibling.style.transform = '');
    }

    this.swipeHandler.setCursor('');

    if(this.scrollable) {
      this.scrollable.container.removeEventListener('scroll', this.onScroll);
    }

    this.list.ownerDocument.defaultView?.removeEventListener('resize', this.onWindowResize);

    if(!IS_TOUCH_SUPPORTED) {
      // Swallow the click that ends the reorder on the active window's body (the PiP doc when popped
      // out), else the post-drag click isn't suppressed there. (The drag itself runs via SwipeHandler.)
      // Without it the row the drag began on is acted upon (a chat list in selection mode toggles it).
      swallowNextClick(getOverlayRoot());
    }

    if(context) {
      this.onDrop?.(context);
    }

    // * as long as the transition of what settles (sortable-item-transition), timed by the window the list is in: the
    // * tab under a Document PiP one can have its timers held back
    // * The app leaving that window (a Document PiP one closed) ends the wait at once: the window's timers go with it
    if(settle && liteMode.isAvailable('motion')) {
      const win = this.list.ownerDocument.defaultView || window;
      await new Promise<void>((resolve) => {
        const done = () => {
          win.clearTimeout(timeout);
          stopWaiting();
          resolve();
        };
        const timeout = win.setTimeout(done, STANDARD_TRANSITION_IN_TIME);
        const stopWaiting = onBeforeAppWindowChange(done);
      });
    }

    this.list.classList.remove('is-reordering');
    this.element.classList.remove('is-dragging');
    if(this.moveInDom) {
      positionElementByIndex(this.element, this.list, newIdx, idx);
    }
    [this.element, ...siblings].forEach((element) => {
      element.style.transform = '';
    });

    this.clearState();
    this.onEnd?.();

    // cancelClick = true;

    if(!context) {
      return;
    }

    this.onSort(idx, newIdx, context);
  };

  // * the cells held over are where they stood at the pick up: a window that changes its size moves them
  private onWindowResize = () => {
    this.cancel();
  };

  // * `dir` is set again on every language applied, to the value it has too: only a change counts
  private onDirectionChange = (records: MutationRecord[]) => {
    if(records.some((record) => record.oldValue !== (record.target as HTMLElement).getAttribute('dir'))) {
      this.cancel();
    }
  };

  private clearState() {
    this.pickedUp = false;
    this.released = false;
    this.pickUpX =
      this.pickUpY =
      this.pointerX =
      this.pointerY =
      this.target =
      this.slots =
      this.from =
      this.to =
      this.inlineSign =
      this.gap =
      this.element =
      this.siblings =
      this.items =
      this.elementRect =
      this.minY =
      this.maxY =
      this.passedHeight =
      this.moveDirection =
      this.startScrollPos =
      this.addScrollPos =
      this.touchId =
      this.lineDiff =
      this.gridDiff =
      this.foreignRects =
      this.lineSizes =
      undefined;
  }

  private getSortableTarget(target: HTMLElement) {
    if(!target) {
      return;
    }

    const child = this.itemSelector ?
      target.closest<HTMLElement>(this.itemSelector) :
      findUpAsChild(target as HTMLElement, this.list);
    return child && this.list.contains(child) && isSortableElement(child, this.sortableClassName) ? child : undefined;
  }
}
