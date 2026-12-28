import {Component, getOwner} from 'solid-js';
import {render} from 'solid-js/web';
import {LangPackKey} from '@lib/langPack';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {InstanceOf} from '@types';
import {SliderSuperTab} from '@components/slider';
import {CALLING_BACK, HELD_BY_TAB_ABOVE, isHeldByTabAbove, isListenedTo, SliderSuperTabEventable} from '@components/sliderTab';
import {EventListenerListeners} from '@helpers/eventListenerBase';
import {PromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {SuperTabProvider} from '@components/solidJsTabs/superTabProvider';
import {hotHost, HotHost, hotReload, renderInHotHost} from '@helpers/hotModule';
import type {MiddlewareHelper} from '@helpers/middleware';

const URL = '/src/components/solidJsTabs/scaffoldSolidJSTab.tsx';

type ScaffoldSolidJSTabArgs<Payload> = {
  title: LangPackKey | ((payload: Payload) => LangPackKey);
  getComponentModule: () => Promise<{default: Component}>;
  onOpenAfterTimeout?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
  onClose?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
  onCloseAfterTimeout?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
};

type ScaffoledClass<Payload = void> = new (...args: ConstructorParameters<typeof SliderSuperTab>) => SliderSuperTab & {
  payload: Payload;
  init(payload: Payload, overrideTitle?: LangPackKey): Promise<void>;
};

export function renderSolidJSTab(TabComponent: Component, self: SliderSuperTab, container: HTMLElement) {
  const promiseCollectorHelper = PromiseCollector.createHelper();
  const dispose = render(() => (
    <SolidJSHotReloadGuardProvider>
      <PromiseCollector onCollect={promiseCollectorHelper.onCollect}>
        <SuperTabProvider self={self}>
          <TabComponent />
        </SuperTabProvider>
      </PromiseCollector>
    </SolidJSHotReloadGuardProvider>
  ), container);

  return {dispose, ready: promiseCollectorHelper.await()};
}

/** The tab's component also fills the tab around it (its header, its scrollable), so a hot update builds the tab again from what it was before that */
export function renderHotTab(TabComponent: Component, self: SliderSuperTab, container: HTMLElement, onRerender?: {before: () => void, after: () => Promise<unknown>} | false) {
  if(!import.meta.hot || !self.container) return renderSolidJSTab(TabComponent, self, container);

  const {header, title, content, scrollable, closeBtn} = self;
  const before = [self.container, header, title, content, scrollable.container, container].map((element) => ({
    element,
    className: element.className,
    children: Array.from(element.childNodes)
  }));

  // what the previous run listens to on the tab would save what it holds as the tab ends; whoever opened the tab listens on
  const ownListeners: (() => void)[] = [];
  let isFilling = false;
  if(self instanceof SliderSuperTabEventable) {
    const {eventListener} = self;
    // by its opener, right after the call that opened it
    if(isListenedTo(self)) CALLING_BACK!.add(self);
    const add = eventListener.addEventListener;
    eventListener.addEventListener = function(name, callback, options) {
      if(isFilling || getOwner()) ownListeners.push(() => eventListener.removeEventListener(name, callback));
      else CALLING_BACK!.add(self);
      return add.call(this, name, callback, options);
    };
  }

  // what a component sets on its tab for the tab's opening and closing
  const steps = self as unknown as Partial<Record<'_onOpenAfterTimeout' | '_onClose' | '_onCloseAfterTimeout', () => void>>;
  const host: HotHost = {
    filled: true,
    rerender: () => {
      if(isHeldByTabAbove(self)) {
        hotReload(URL, HELD_BY_TAB_ABOVE);
        return;
      }

      const {scrollTop} = scrollable.container;
      steps._onClose?.();
      steps._onCloseAfterTimeout?.();
      steps._onOpenAfterTimeout = steps._onClose = steps._onCloseAfterTimeout = undefined;
      rendered.dispose();
      self.listenerSetter.removeAll();
      isRefilling = true;
      filling.destroy();
      isRefilling = false;
      if(onRerender) onRerender.before();
      ownListeners.splice(0).forEach((remove) => remove());
      self.closeBtn = closeBtn;
      before.forEach(({element, className, children}) => {
        const opened = ['active', 'from', 'to'].filter((name) => element.classList.contains(name));
        element.className = className;
        element.classList.add(...opened);
        element.replaceChildren(...children);
      });
      rendered = render();
      scrollable.append(container);
      const filled = onRerender ? onRerender.after() : undefined;
      Promise.all([rendered.ready, filled]).then(() => {
        steps._onOpenAfterTimeout?.();
        scrollable.container.scrollTop = scrollTop;
      }, (err) => hotReload(URL, 'the tab could not be filled again', err));
    }
  };
  // what the component leaves on the tab's, however late, ends with each run of it; what the opener left there before, with the tab
  const {middlewareHelper} = self;
  let filling: MiddlewareHelper, isRefilling = false;
  const render = () => {
    isFilling = true;
    self.middlewareHelper = filling = middlewareHelper.get().create();
    filling.onDestroy(() => isRefilling || middlewareHelper.destroy());
    const rendered = renderInHotHost(host, () => renderSolidJSTab(TabComponent, self, container));
    const onFilled = () => {
      isFilling = false;
    };
    rendered.ready.then(onFilled, onFilled);
    return rendered;
  };
  let rendered = render();
  hotHost(import.meta.hot, self.container, host);

  return {ready: rendered.ready, dispose: () => rendered.dispose()};
}

export function scaffoldSolidJSTab<Payload = void>({
  title,
  getComponentModule,
  onOpenAfterTimeout,
  onClose,
  onCloseAfterTimeout
}: ScaffoldSolidJSTabArgs<Payload>): ScaffoledClass<Payload> {
  return class extends SliderSuperTab {
    public payload: Payload;

    private dispose?: () => void;

    public async init(payload: Payload, overrideTitle?: LangPackKey) {
      this.setTitle(overrideTitle || (typeof title === 'function' ? title(payload) : title));
      this.payload = payload;

      const div = document.createElement('div');

      const {default: Component} = await getComponentModule();

      const {dispose, ready} = renderHotTab(Component, this, div);
      this.dispose = dispose;

      this.scrollable.append(div);

      await ready;
    }

    protected onClose() {
      onClose?.call?.(this);
    }

    protected onCloseAfterTimeout() {
      onCloseAfterTimeout?.call?.(this);
      this.dispose?.();
      super.onCloseAfterTimeout();
    }

    protected onOpenAfterTimeout() {
      onOpenAfterTimeout?.call?.(this);
    }
  } as ScaffoledClass<Payload>;
}


type ScaffoldSolidJSTabEventableArgs<Payload> = {
  title: LangPackKey | ((payload: Payload) => LangPackKey);
  getComponentModule: () => Promise<{default: Component}>;
  onOpenAfterTimeout?: (this: InstanceOf<ScaffoledEventableClass<Payload>>) => void;
};

type ScaffoledEventableClass<Payload = void, Events extends EventListenerListeners = {}> =
  new (...args: ConstructorParameters<typeof SliderSuperTab>) => SliderSuperTabEventable<Events> & {
    payload: Payload;
    init(payload: Payload, overrideTitle?: LangPackKey): Promise<void>;
  };

export function scaffoldSolidJSTabEventable<Payload = void, Events extends EventListenerListeners = {}>({
  title,
  getComponentModule,
  onOpenAfterTimeout
}: ScaffoldSolidJSTabEventableArgs<Payload>): ScaffoledEventableClass<Payload, Events> {
  return class extends SliderSuperTabEventable<Events> {
    public payload: Payload;

    private dispose?: () => void;

    public async init(payload: Payload, overrideTitle?: LangPackKey) {
      this.setTitle(overrideTitle || (typeof title === 'function' ? title(payload) : title));
      this.payload = payload;

      const div = document.createElement('div');

      const {default: Component} = await getComponentModule();

      const {dispose, ready} = renderHotTab(Component, this, div);
      this.dispose = dispose;

      this.scrollable.append(div);

      await ready;
    }

    public onCloseAfterTimeout() {
      this.dispose?.();
      return super.onCloseAfterTimeout();
    }

    protected onOpenAfterTimeout() {
      onOpenAfterTimeout?.call?.(this);
    }
  } as ScaffoledEventableClass<Payload, Events>;
}
