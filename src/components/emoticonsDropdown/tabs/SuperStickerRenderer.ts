import mediaSizes from '@helpers/mediaSizes';
import {MyDocument} from '@appManagers/appDocsManager';
import {ReadingManagers} from '@lib/managers';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import LazyLoadQueue from '@components/lazyLoadQueue';
import LazyLoadQueueRepeat from '@components/lazyLoadQueueRepeat';
import wrapSticker from '@components/wrappers/sticker';
import safeAssign from '@helpers/object/safeAssign';
import {getMiddleware, Middleware} from '@helpers/middleware';
import noop from '@helpers/noop';

export default class SuperStickerRenderer {
  public lazyLoadQueue: LazyLoadQueueRepeat;
  private animated: Set<HTMLElement> = new Set();
  private regularLazyLoadQueue: LazyLoadQueue;
  private group: AnimationItemGroup;
  private managers: ReadingManagers;
  private intersectionObserverInit: IntersectionObserverInit;
  private visibleRenderOptions: Partial<Parameters<typeof wrapSticker>[0]>;
  private withLock: boolean
  private playOnHover: boolean

  constructor(options: {
    regularLazyLoadQueue: LazyLoadQueue;
    group: AnimationItemGroup;
    managers: ReadingManagers;
    intersectionObserverInit?: SuperStickerRenderer['intersectionObserverInit'];
    visibleRenderOptions?: SuperStickerRenderer['visibleRenderOptions'];
    withLock?: boolean
    playOnHover?: boolean
  }) {
    options.withLock ??= true;
    safeAssign(this, options);

    this.lazyLoadQueue = new LazyLoadQueueRepeat(undefined, ({target, visible}) => {
      if(!visible) {
        this.processInvisible(target);
      }
    }, this.intersectionObserverInit);
  }

  public clear() {
    this.lazyLoadQueue.clear();
    this.animated.forEach((element) => {
      element.middlewareHelper?.destroy();
    });
    this.animated.clear();
  }

  public destroy() {
    this.clear();
  }

  public renderSticker(
    doc: MyDocument,
    element?: HTMLElement,
    loadPromises?: Promise<any>[],
    middleware?: Middleware
  ) {
    if(!element) {
      element = document.createElement('div');
      element.classList.add('grid-item', 'super-sticker');
      element.dataset.docId = '' + doc.id;
      element.dataset.emoji = doc.stickerEmojiRaw || '';

      if(doc.animated) {
        this.observeAnimated(element);
      }
    }

    element.middlewareHelper ??= middleware ? middleware.create() : getMiddleware();

     wrapSticker({
      doc,
      div: element,
      lazyLoadQueue: this.regularLazyLoadQueue,
      group: this.group,
      onlyThumb: doc.animated,
      loadPromises,
      middleware: element.middlewareHelper.get(),
      ...(doc.animated ? {} : this.visibleRenderOptions || {})
    });

    if(this.playOnHover) {
      element.addEventListener('mouseenter', () => {
        const renderer = this.rendererByElement.get(element);
        if(renderer && 'playOrRestart' in renderer) {
          renderer.playOrRestart()
        }
      })
    }

    return element;
  }

  public observeAnimated(element: HTMLElement) {
    this.animated.add(element);
    this.lazyLoadQueue.observe({
      div: element,
      load: this.processVisible
    });
  }

  public unobserveAnimated(element: HTMLElement) {
    element.middlewareHelper?.destroy();
    this.animated.delete(element);
    this.lazyLoadQueue.delete({div: element});
  }

  public deleteSticker(element: HTMLElement) {
    return this.unobserveAnimated(element);
  }

  private checkAnimationContainer = (element: HTMLElement, visible: boolean) => {
    const players = animationIntersector.getAnimations(element);
    players.forEach((player) => {
      if(!visible) {
        animationIntersector.removeAnimation(player);
      } else {
        animationIntersector.checkAnimation(player, false);
      }
    });
  };

  private rendererByElement = new WeakMap<HTMLElement, Awaited<Awaited<ReturnType<typeof wrapSticker>>['render']>>();
  private processVisible = async(element: HTMLElement) => {
    const docId = element.dataset.docId;
    const doc = await this.managers.appDocsManager.getDoc(docId);

    const size = mediaSizes.active.esgSticker.width;

    element.middlewareHelper ??= getMiddleware();
    element.middlewareHelper.clean();

    const promise = wrapSticker({
      doc,
      div: element,
      width: size,
      height: size,
      lazyLoadQueue: null,
      group: this.group,
      onlyThumb: false,
      play: true,
      loop: true,
      withLock: this.withLock,
      middleware: element.middlewareHelper.get(),
      ...(this.visibleRenderOptions || {})
    }).then(({render}) => render);

    promise.then(() => {
      this.checkAnimationContainer(element, this.lazyLoadQueue.intersector.isVisible(element));
    }, noop);

    if(this.playOnHover) {
      promise.then(renderer => {
        this.rendererByElement.set(element, renderer);
      });
    }

    return promise;
  };

  public processInvisible = async(element: HTMLElement) => {
    const docId = element.dataset.docId;
    const doc = await this.managers.appDocsManager.getDoc(docId);

    // the await was a real worker round-trip and the cell may be back on screen: bail and leave the old player alive,
    // the visible flip that brought it back already queued processVisible; the dropdown 'closed' sweep clears visibility first, so hidden cells are still demolished
    if(this.lazyLoadQueue.intersector.isVisible(element)) {
      return;
    }

    this.checkAnimationContainer(element, false);

    element.middlewareHelper?.clean();
    // no replaceChildren: the thumb re-wrap adopts the dead canvas (pixels retained) as its bottom layer, so a mis-timed demolition cannot produce an empty frame
    this.renderSticker(doc, element as HTMLDivElement);
  };
}
