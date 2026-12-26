import EventListenerBase, {EventListenerListeners} from '@helpers/eventListenerBase';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, Middleware, MiddlewareHelper} from '@helpers/middleware';
import noop from '@helpers/noop';
import {AppManagers} from '@lib/managers';
import {i18n, LangPackKey} from '@lib/langPack';
import ButtonIcon from '@components/buttonIcon';
import Scrollable from '@components/scrollable';
import SidebarSlider from '@components/slider';
import updateScrollRegionFocusable from '@helpers/dom/scrollRegion';
import {hotHost, hotReload} from '@helpers/hotModule';

export interface SliderSuperTabConstructable<T extends SliderSuperTab = any> {
  new(slider?: SidebarSlider, destroyable?: boolean): T;
}

export interface SliderSuperTabEventableConstructable {
  new(slider?: SidebarSlider, destroyable?: boolean): SliderSuperTabEventable;
}

export default class SliderSuperTab {
  public static getInitArgs?(...args: any[]): any;
  public static noSame?: boolean;

  public container: HTMLElement;

  public header: HTMLElement;
  public closeBtn: HTMLElement;
  public title: HTMLElement;

  public content: HTMLElement;
  public scrollable: Scrollable;

  public slider: SidebarSlider;
  public destroyable: boolean;
  public listenerSetter: ListenerSetter;
  protected inited = false;

  public managers: AppManagers;
  public middlewareHelper: MiddlewareHelper;
  public openMiddleware?: Middleware;

  public isConfirmationNeededOnClose?: () => void | boolean | Promise<any>;

  public shown: CancellablePromise<void> = deferredPromise<void>();

  public resetShown() {
    if(this.shown.isFulfilled) {
      this.shown = deferredPromise<void>();
    }
  }

  constructor(slider?: SidebarSlider, destroyable?: boolean) {
    this._constructor(slider, destroyable);
  }

  public _constructor(slider?: SidebarSlider, destroyable = true): any {
    this.slider = slider!;
    this.middlewareHelper = slider ? slider.getMiddleware().create() : getMiddleware();
    this.destroyable = destroyable;

    this.container = document.createElement('div');
    this.container.classList.add('tabs-tab', 'sidebar-slider-item');

    this.header = document.createElement('div');
    this.header.classList.add('sidebar-header');

    this.closeBtn = ButtonIcon('left sidebar-close-button', {noRipple: true});
    this.title = document.createElement('div');
    this.title.classList.add('sidebar-header__title');
    this.header.append(this.closeBtn, this.title);

    this.content = document.createElement('div');
    this.content.classList.add('sidebar-content');

    this.scrollable = new Scrollable(this.content, undefined, undefined, true);
    this.scrollable.attachBorderListeners(this.container);

    this.container.append(this.header, this.content);

    this.slider?.addTab(this);

    this.listenerSetter = new ListenerSetter();
  }

  public close() {
    return this.slider.closeTab(this);
  }

  public async open(...args: Parameters<typeof this['init']>) {
    const session = getManagersSession(this.managers);
    if(this.init && !this.inited) {
      // a class fills its tab once; the ones of a component say in `init` how they do it again
      if(import.meta.hot) {
        hotHost(import.meta.hot, this.container, {rerender: () => renewTab!(this, args)});
        if([...args, ...args.flatMap((arg) => arg && typeof(arg) === 'object' ? Object.values(arg) : [])].some((arg) => typeof(arg) === 'function') || isListenedTo(this)) {
          CALLING_BACK!.add(this);
        }
      }


      try {
        const result = this.init(...args);
        this.inited = true;

        if(result instanceof Promise) {
          await result;
        }
      } catch(err) {
        console.error('open tab error', err);
      }
    }

    if(isSessionLeaving(session) || (this.openMiddleware && !this.openMiddleware())) {
      this.onCloseAfterTimeout();
      return;
    }

    updateScrollRegionFocusable(this.scrollable.container, this.title.textContent);

    this.slider.selectTab(this);
  }

  public init(...args: any[]): Promise<any> | any {

  }

  protected onOpen() {}
  protected onOpenAfterTimeout() {}
  protected onClose() {}

  protected onCloseAfterTimeout() {
    if(this.destroyable) { // ! WARNING, пока что это будет работать только с самой последней внутренней вкладкой !
      this.slider?.deleteTab(this);
      this.container.remove();
      this.scrollable.destroy();
      this.listenerSetter?.removeAll();
      this.middlewareHelper?.destroy();
    }
  }

  protected setTitle(key: LangPackKey) {
    this.title.replaceChildren(i18n(key));
  }
}

export const HELD_BY_TAB_ABOVE = 'the tab opened from it hands what is chosen there to what it was made with';

// the tabs whose opener gave them functions, or listens to them
export const CALLING_BACK = import.meta.hot && new WeakSet<SliderSuperTab>();

export const isListenedTo = (tab: SliderSuperTab & {eventListener?: EventListenerBase<any>}) =>
  Object.values(tab.eventListener?.['listeners'] ?? {}).some((listeners) => listeners?.size);

/** Whether a tab opened from this one is to call it later */
export function isHeldByTabAbove(tab: SliderSuperTab) {
  const history = tab.slider?.getHistory() ?? [], idx = history.indexOf(tab);
  return idx !== -1 && history.slice(idx + 1).some((above) => CALLING_BACK!.has(above as SliderSuperTab));
}

/** A tab made and filled anew in the place of the open one */
const renewTab = import.meta.hot && (async(tab: SliderSuperTab, args: unknown[]) => {
  if(isHeldByTabAbove(tab)) {
    hotReload('/src/components/sliderTab.ts', HELD_BY_TAB_ABOVE);
    return;
  }

  const {slider} = tab, history = slider.getHistory();
  const {scrollTop} = tab.scrollable.container;
  // past `createTab`, which hands back the open one of a `noSame` tab
  const next = new (tab.constructor as SliderSuperTabConstructable<SliderSuperTab>)(slider, tab.destroyable);
  next.managers = tab.managers;
  next.openMiddleware = tab.openMiddleware;
  hotHost(import.meta.hot, next.container, {rerender: () => renewTab!(next, args)});
  try {
    await next.init(...args);
  } catch(err) {
    hotReload('/src/components/sliderTab.ts', 'a tab could not be filled again', err);
    // one that is not filled may have nothing to end
    next['onCloseAfterTimeout']();
    return;
  }

  next['inited'] = true;
  updateScrollRegionFocusable(next.scrollable.container, next.title.textContent);

  const idx = history.indexOf(tab);
  if(idx === -1) {
    next['onCloseAfterTimeout']();
    return;
  }

  history[idx] = next;
  const items = slider['navigationItemsByTab'].get(tab);
  if(items) slider['navigationItemsByTab'].set(next, items);
  next.container.classList.toggle('active', tab.container.classList.contains('active'));
  if(slider['_selectTab'].getFrom() === tab.container) slider['_selectTab'].setFrom(next.container);
  tab.container.replaceWith(next.container);
  tab['onClose']();
  tab['onCloseAfterTimeout']();
  next['onOpen']();
  next['onOpenAfterTimeout']();
  next.shown.resolve();
  next.scrollable.container.scrollTop = scrollTop;
});

export class SliderSuperTabEventable<T extends EventListenerListeners = {}> extends SliderSuperTab {
  public eventListener: EventListenerBase<{
    destroy: () => void | Promise<any>,
    destroyAfter: (promise: Promise<void>) => void,
    close: () => void
  } & T>;

  constructor(slider?: SidebarSlider) {
    super(slider);
    this.eventListener = new EventListenerBase();
  }

  onClose() {
    // @ts-ignore
    this.eventListener.dispatchEvent('close');
  }

  onCloseAfterTimeout() {
    // @ts-ignore
    const results = this.eventListener.dispatchResultableEvent('destroy');
    // @ts-ignore
    this.eventListener.dispatchEvent('destroyAfter', Promise.all(results).then(noop, noop));
    this.eventListener.cleanup();
    return super.onCloseAfterTimeout();
  }
}
