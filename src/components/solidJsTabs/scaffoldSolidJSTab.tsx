import {Component} from 'solid-js';
import {render} from 'solid-js/web';
import {LangPackKey} from '@lib/langPack';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {InstanceOf} from '@types';
import {SliderSuperTab} from '@components/slider';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {EventListenerListeners} from '@helpers/eventListenerBase';
import {PromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {SuperTabProvider} from '@components/solidJsTabs/superTabProvider';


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

      const {dispose, ready} = renderSolidJSTab(Component, this, div);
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

      const {dispose, ready} = renderSolidJSTab(Component, this, div);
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
