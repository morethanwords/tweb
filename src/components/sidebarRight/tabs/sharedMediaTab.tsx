import SidebarSlider, {SliderSuperTab} from '@components/slider';
import rootScope from '@lib/rootScope';
import AppSearchSuper, {SearchSuperMediaType} from '@components/appSearchSuper';
import {renderHotTab} from '@components/solidJsTabs/scaffoldSolidJSTab';
import type {ChatSetPeerOptions} from '@lib/appImManager';
import noop from '@helpers/noop';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';

export type SharedMediaImpl = {
  setQuery: () => void;
  fillProfileElements: () => Promise<() => void>;
  loadSidebarMedia: (single: boolean, justLoad?: boolean) => Promise<any>;
  setSearchTab: (type: SearchSuperMediaType) => void;
  setLoadMutex: (promise: Promise<any>) => void;
};

export default class AppSharedMediaTab extends SliderSuperTab {
  public peerId: PeerId;
  public threadId: number | undefined;
  public isFirst: boolean;
  public noProfile: boolean;
  public isDialog = true;
  public openChatStack: ChatSetPeerOptions['stack'];
  public peerChanged: boolean;
  public searchSuper: AppSearchSuper;

  private _impl: SharedMediaImpl;
  private _renderPromise: Promise<void>;
  private _dispose: () => void;
  private _profilePromise: Promise<() => void> | undefined;
  private _readyPromise: Promise<void> | undefined;
  private _mediaPromise: Promise<any> | undefined;
  private _destroyed = false;
  public isLoaded = false;
  private _loadedPromise: CancellablePromise<void> | undefined;

  private _render() {
    if(this._renderPromise) return this._renderPromise;

    const div = document.createElement('div');

    return this._renderPromise = (async() => {
      const {default: Component} = await import('./sharedMedia');
      if(this._destroyed) return;

      const {dispose, ready} = renderHotTab(Component, this, div, !!import.meta.hot && {
        before: () => {
          this.searchSuper.destroy();
          // it took the tab's own scrolling with it
          this.scrollable.setListeners();
          this.scrollable.attachBorderListeners(this.container);
        },
        after: () => {
          this._impl.setQuery();
          this.peerChanged = true;
          this._profilePromise = this._readyPromise = this._mediaPromise = undefined;
          return this.ensureLoaded();
        }
      });
      this._dispose = dispose;

      this._impl.setQuery();
      this.scrollable.append(div);

      await ready;
    })();
  }

  public init() {
    return this.ensureLoaded();
  }

  public async open(middleware?: () => boolean) {
    await this.ensureLoaded().catch((err) => console.error('open tab error', err));
    if(this._destroyed || (middleware && !middleware())) return;
    // * no asynchronous initialization remains for the base class: a replaced chat must not open its old tab
    this.inited = true;
    return (super.open as () => Promise<void>)();
  }

  public ensureLoaded() {
    const {peerId, threadId} = this;
    return this._readyPromise ??= this.fillProfileElements().then((apply) => {
      if(this._destroyed || this.peerId !== peerId || this.threadId !== threadId) return;
      apply();
      this._mediaPromise = this.loadSidebarMedia(true);
    });
  }

  public whenLoaded(): Promise<void> {
    if(this.isLoaded) return Promise.resolve();
    return this._loadedPromise ??= deferredPromise<void>();
  }

  public setPeer(peerId: PeerId, threadId?: number) {
    if(this.peerId === peerId && this.threadId === threadId) return false;

    this.peerId = peerId;
    this.threadId = threadId;
    this.noProfile ??= peerId === rootScope.myId;
    this.peerChanged = true;
    this._profilePromise = undefined;
    this._readyPromise = undefined;
    this._mediaPromise = undefined;
    this.isLoaded = false;
    this._loadedPromise = undefined;

    this._impl?.setQuery();

    return true;
  }

  public fillProfileElements() {
    if(this._profilePromise) return this._profilePromise;
    const {peerId, threadId} = this;
    return this._profilePromise = this._render().then(async() => {
      if(this._destroyed || this.peerId !== peerId || this.threadId !== threadId) return noop;
      const apply = await this._impl?.fillProfileElements();
      let applied = false;
      return () => {
        if(applied || this._destroyed || this.peerId !== peerId || this.threadId !== threadId) return;
        applied = true;
        apply?.();
        this.isLoaded = true;
        this._loadedPromise?.resolve();
      };
    });
  }

  public loadSidebarMedia(single: boolean, justLoad?: boolean) {
    if(this._impl) return this._impl.loadSidebarMedia(single, justLoad);
    return this._render().then(() => this._impl?.loadSidebarMedia(single, justLoad));
  }

  public async setSearchTab(type: SearchSuperMediaType) {
    const {peerId, threadId} = this;
    await this.ensureLoaded();
    // Wait for the initial counters to choose the default tab before applying the deep link.
    await this._mediaPromise;
    if(this._destroyed || this.peerId !== peerId || this.threadId !== threadId) return;
    this._impl?.setSearchTab(type);
  }

  public setLoadMutex(promise: Promise<any>) {
    if(this._impl) return this._impl.setLoadMutex(promise);
    this._render().then(() => this._impl?.setLoadMutex(promise));
  }

  onOpenAfterTimeout() {
    super.onOpenAfterTimeout();

    this.scrollable.onScroll();
  }

  onCloseAfterTimeout() {
    super.onCloseAfterTimeout();

    if(this.destroyable) {
      this.searchSuper?.destroy();
    }

    this._dispose?.();
  }

  public destroy() {
    this._destroyed = true;
    this.destroyable = true;
    this.onCloseAfterTimeout();
  }

  public static async open(
    slider: SidebarSlider,
    peerId: PeerId,
    options: Partial<Pick<AppSharedMediaTab, 'noProfile' | 'isFirst' | 'isDialog' | 'openChatStack'>> = {}
  ) {
    const tab = slider.createTab(AppSharedMediaTab, true);
    tab.isFirst = true;
    Object.assign(tab, options);
    try {
      tab.setPeer(peerId);
      (await tab.fillProfileElements())();
      await (tab._mediaPromise = tab.loadSidebarMedia(true));
      tab._readyPromise = Promise.resolve();
    } catch(err) {
      tab.destroy();
      throw err;
    }

    return tab.open();
  }
}
