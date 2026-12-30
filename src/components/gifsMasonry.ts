import type {MyDocument} from '@appManagers/appDocsManager';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import Scrollable from '@components/scrollable';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {doubleRaf} from '@helpers/schedulers';
import {ReadingManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import LazyLoadQueueRepeat2 from '@components/lazyLoadQueueRepeat2';
import wrapVideo from '@components/wrappers/video';
import noop from '@helpers/noop';
import {MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';

type GifCell = HTMLElement & {videoMiddleware?: MiddlewareHelper};

export default class GifsMasonry {
  public lazyLoadQueue: LazyLoadQueueRepeat2;
  private scrollPromise: CancellablePromise<void>;
  private timeout: number = 0;
  private managers: ReadingManagers;
  private middlewareHelper: MiddlewareHelper;
  private map: Map<DocId, HTMLElement>;

  constructor(
    private element: HTMLElement,
    private group: AnimationItemGroup,
    private scrollable: Scrollable,
    attach = true
  ) {
    this.managers = rootScope.managers;
    this.middlewareHelper = getMiddleware();
    this.map = new Map();
    this.scrollPromise = deferredPromise<void>();
    this.scrollPromise.resolve();

    this.lazyLoadQueue = new LazyLoadQueueRepeat2(undefined, ({target, visible}) => {
      if(visible) {
        this.processVisibleDiv(target);
      } else {
        this.processInvisibleDiv(target);
      }
    });

    if(attach) {
      this.attach();
    }
  }

  private onScroll = () => {
    if(this.timeout) {
      clearTimeout(this.timeout);
    } else {
      this.scrollPromise = deferredPromise<void>();
    }

    this.timeout = window.setTimeout(() => {
      this.timeout = 0;
      this.scrollPromise.resolve();
    }, 150);
  };

  public attach() {
    this.scrollable.container.addEventListener('scroll', this.onScroll);
  }

  public detach() {
    this.clear();
    this.scrollable.container.removeEventListener('scroll', this.onScroll);
    this.middlewareHelper.destroy();
  }

  public clear() {
    this.lazyLoadQueue.clear();
  }

  private processVisibleDiv(div: GifCell) {
    const video = div.querySelector('video');
    if(video) {
      return;
    }

    const docId = div.dataset.docId;
    if(!docId) {
      return;
    }

    const load = () => {
      const promise = Promise.all([this.managers.appDocsManager.getDoc(docId), this.scrollPromise]).then(async([doc]) => {
        if(!this.lazyLoadQueue.intersector.isVisible(div)) {
          this.processInvisibleDiv(div);
          return;
        }

        const middlewareHelper = div.middlewareHelper;
        if(!middlewareHelper) {
          return;
        }

        // The cell's preview may still be downloading when playback starts.
        div.videoMiddleware?.destroy();
        div.videoMiddleware = middlewareHelper.get().create();
        const middleware = div.videoMiddleware.get();
        const res = await wrapVideo({
          doc,
          container: div as HTMLDivElement,
          lazyLoadQueue: undefined,
          group: this.group,
          noInfo: true,
          noPreview: true,
          canAutoplay: true, // autoplay turned off is for the chats: here a GIF is chosen by how it moves (tdesktop, Android, iOS)
          middleware
        });

        middleware.onDestroy(() => res.video?.remove());
        try {
          await res.loadPromise;
        } finally {
          if(!this.lazyLoadQueue.intersector.isVisible(div)) {
            this.processInvisibleDiv(div);
          }
        }
      });

      return promise;
    };

    this.lazyLoadQueue.push({div, load});
  }

  public processInvisibleDiv = (div: GifCell) => {
    return this.scrollPromise.then(async() => {
      if(this.lazyLoadQueue.intersector.isVisible(div)) {
        return;
      }

      if(div.querySelector('img, canvas')) {
        await doubleRaf();
      }

      if(this.lazyLoadQueue.intersector.isVisible(div)) {
        return;
      }

      div.videoMiddleware?.destroy();
      div.videoMiddleware = undefined;
    });
  };

  public addBatch(docs: MyDocument[]) {
    docs.forEach((doc) => this.add(doc));
  }

  public update(docs: MyDocument[]) {
    for(const [docId] of this.map) {
      if(!docs.some((doc) => doc.id === docId)) {
        this.delete(docId);
      }
    }

    this.addBatch(docs);
    for(let i = 0, length = docs.length; i < length; ++i) {
      const element = this.map.get(docs[i].id);
      if(element) {
        positionElementByIndex(element, this.element, i);
      }
    }
  }

  public add(doc: MyDocument, appendTo = this.element) {
    // * a cell of the caller's own is filled anyway, or a repeated GIF would leave it empty
    if(appendTo === this.element && this.map.has(doc.id)) {
      return;
    }

    const div = document.createElement('div');
    div.classList.add('gif', 'grid-item');
    div.dataset.docId = '' + doc.id;
    div.middlewareHelper = this.middlewareHelper.get().create();
    this.map.set(doc.id, div);

    appendTo.append(div);

    this.lazyLoadQueue.observe({div, load: noop as any});

    wrapVideo({
      doc,
      container: div as HTMLDivElement,
      lazyLoadQueue: undefined,
      noInfo: true,
      onlyPreview: true,
      middleware: div.middlewareHelper.get()
    });
  }

  public delete(docId: DocId) {
    const div = this.map.get(docId);
    if(div) {
      div.remove();
      div.middlewareHelper?.destroy();
      this.map.delete(docId);
    }
  }
}
