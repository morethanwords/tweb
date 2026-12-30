/*
 * The PDF viewer that runs INSIDE the sandboxed frame (jail.ts): an opaque origin with no network, no storage and nothing of the app's.
 * It reaches the frame as source text — `(${pdfFrameMain})()` in an inline script — so its body must stand on its own:
 *   - nothing from the module scope (no constants, no imported values: `import type` only);
 *   - no `import()` and no `import.meta` (the dev server rewrites both through its own helpers);
 *   - no class fields or private members (the es2020 build lowers them through helpers);
 *   - nothing of the hot updates' (`@refresh skip`, which the dev server reads here).
 * `src/tests/pdfViewerFrame.test.ts` holds it to that.
 */
import type * as PdfjsLib from 'pdfjs-dist';
import type * as PdfjsViewer from 'pdfjs-dist/web/pdf_viewer.mjs';
import type {PdfAssetKind, PdfFindCount, PdfFrameInit, PdfFrameMessage, PdfHostMessage, PdfViewPosition} from '@components/pdfViewer/protocol';

export default function pdfFrameMain() {
  const token = document.querySelector<HTMLMetaElement>('meta[name="viewer-token"]')?.content;
  let port: MessagePort;
  let lastAssetId = 0;
  const assetRequests = new Map<number, {resolve: (data: Uint8Array) => void, reject: (error: Error) => void}>();

  const send = (message: PdfFrameMessage) => {
    port.postMessage(message);
  };

  // nothing in the frame follows a link by itself: every activation of an anchor is cancelled first of all (WebKit starts connecting to a
  // link's host as the navigation begins, before the sandbox refuses it); a pressed link goes to the app, which asks before it opens it.
  // Links within the document (`#…`) are pdf.js's own
  const onLinkActivation = (e: MouseEvent) => {
    const anchor = (e.target as Element).closest?.('a, area');
    if(!anchor) {
      return;
    }

    e.preventDefault();
    const href = anchor.getAttribute('href');
    if(!href || href.startsWith('#')) {
      return;
    }

    e.stopPropagation();
    if(e.isTrusted && port && anchor instanceof HTMLAnchorElement && (e.type === 'click' || e.button === 1)) {
      send({type: 'link', url: anchor.href});
    }
  };
  window.addEventListener('click', onLinkActivation, true);
  window.addEventListener('auxclick', onLinkActivation, true);

  // pdf.js copies a Select All through the clipboard API, which a sandboxed frame is not allowed: the browser's own copy is let through
  window.addEventListener('copy', (e) => {
    const hiddenCopyElement = document.getElementById('hiddenCopyElement');
    if(hiddenCopyElement && document.getSelection()?.containsNode(hiddenCopyElement)) {
      e.stopPropagation();
    }
  }, true);

  // a key pressed here never reaches the app's window: Escape, which nothing here takes, is the app's (its back); not one a note pinned open
  // takes (pdf.js closes it by Escape and lets the key go on): the note shown is noted as the key comes down, and it took the key if hidden once pdf.js has had it
  let noteAtEscape: HTMLElement | undefined;
  const shownNoteOf = (target: Element): HTMLElement | undefined => {
    const note = target.closest?.('.popupAnnotation') as HTMLElement | null;
    if(note) {
      return note.hidden ? undefined : note;
    }

    const opener = target.closest?.('.annotationLayer [aria-haspopup="dialog"]');
    return opener?.id ? Array.from(document.querySelectorAll<HTMLElement>('.annotationLayer .popupAnnotation:not([hidden])'))
    .find((shown) => shown.getAttribute('aria-controls')?.split(',').includes(opener.id)) : undefined;
  };
  window.addEventListener('keydown', (e) => {
    noteAtEscape = e.key === 'Escape' ? shownNoteOf(e.target as Element) : undefined;
  }, true);
  window.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && !e.defaultPrevented && port && !noteAtEscape?.hidden) {
      send({type: 'escape'});
    }
    // * 'f', or its place on a layout of other letters, as the app's own shortcuts are read
    const isF = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'f' : e.code === 'KeyF';
    if(isF && (/Mac/.test(navigator.platform) ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey && !e.defaultPrevented && port) {
      e.preventDefault();
      send({type: 'search'});
    }
  });

  const toBlobUrl = (data: BlobPart, type: string) => URL.createObjectURL(new Blob([data], {type}));

  const loadScript = (buffer: ArrayBuffer) => new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = toBlobUrl(buffer, 'text/javascript');
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('script failed to load'));
    document.head.append(script);
  });

  // as text: the frame holds the app's own policy too (a srcdoc document inherits it), which takes
  // a stylesheet from no URL of the frame's
  const loadStyle = (buffer: ArrayBuffer) => {
    const style = document.createElement('style');
    style.textContent = new TextDecoder().decode(buffer);
    document.head.append(style);
  };

  const requestAsset = (kind: PdfAssetKind, filename: string) => new Promise<Uint8Array>((resolve, reject) => {
    const id = ++lastAssetId;
    assetRequests.set(id, {resolve, reject});
    send({type: 'asset', id, kind, filename});
  });

  const setBackground = (background: string) => {
    document.documentElement.style.setProperty('--viewer-background', background);
  };

  const start = async(init: PdfFrameInit) => {
    setBackground(init.background);
    loadStyle(init.css);
    await loadScript(init.lib);
    await loadScript(init.viewer); // reads `globalThis.pdfjsLib`, so after the library
    const lib = (globalThis as any).pdfjsLib as typeof PdfjsLib;
    const viewerLib = (globalThis as any).pdfjsViewer as typeof PdfjsViewer;

    const ICON_PATH = 'app://images/';
    const icons = new Map<string, Promise<string>>();
    const putIcons = (pageDiv: HTMLElement) => {
      pageDiv.querySelectorAll<HTMLImageElement>(`.annotationLayer img[src^="${ICON_PATH}"]`).forEach((image) => {
        const src = image.getAttribute('src');
        if(!src) return;
        const filename = src.slice(ICON_PATH.length);
        let url = icons.get(filename);
        if(!url) {
          icons.set(filename, url = requestAsset('imageResourcesPath', filename).then((data) => toBlobUrl(data as BlobPart, 'image/svg+xml')));
        }

        url.then((blobUrl) => image.src = blobUrl, () => image.removeAttribute('src'));
      });
    };

    // a classic worker (`toClassicWorker`, assets.ts): one that does not start leaves pdf.js waiting, so it is the error that tells
    let rendered = false;
    const worker = new Worker(toBlobUrl(init.worker, 'text/javascript'));
    let imageLeftOut = false;
    worker.addEventListener('message', (e) => {
      if(e.data?.imageLeftOut && !imageLeftOut) {
        imageLeftOut = true;
        send({type: 'imageLeftOut'});
      } else if(e.data?.partLeftOut) {
        pageLeftOut();
      }
    });
    worker.addEventListener('error', (e) => {
      if(!rendered) {
        send({type: 'error', message: 'worker: ' + (e.message || 'failed to start')});
      }
    });
    lib.GlobalWorkerOptions.workerPort = worker;

    // what the worker would fetch itself comes from the app instead; ICC colour profiles are fetched synchronously, which no message can answer:
    // without `useWorkerFetch` pdf.js turns them off and falls back to each colour space's alternate
    class BinaryDataFactory {
      fetch({kind, filename}: {kind: PdfAssetKind, filename: string}) {
        return requestAsset(kind, filename);
      }
    }

    const container = document.getElementById('viewerContainer') as HTMLDivElement;
    if(init.a11y) {
      container.tabIndex = 0;
    }

    // put as the pages are laid out first (all of the first one's size) and again once their own sizes are known, unless the reader has moved by then
    const {view} = init;
    // pdf.js's place meanwhile (page 1 at the zoom set) is not told to the app as the reader's: it would take the saved one's place before it is put back
    let readerMoved = false, viewPending = false, holdView = !!view, pagesKnown = false;
    const restoreView = async() => {
      if(!view || readerMoved) {
        return;
      }

      viewPending = !hasSize();
      if(viewPending) {
        return;
      }

      const pageView = pdfViewer.getPageView(view.page - 1);
      if(pageView && !pageView.pdfPage) {
        const pdfPage = await pdfViewer.pdfDocument?.getPage(view.page).catch((): undefined => undefined);
        if(!pdfPage) {
          holdView = false;
          return;
        }

        pageView.setPdfPage(pdfPage);
      }

      if(!readerMoved) {
        pdfViewer.scrollPageIntoView({
          pageNumber: view.page,
          destArray: [null, {name: 'XYZ'}, view.left, view.top, null],
          allowNegativeOffset: true
        });
        holdView &&= !pagesKnown;
      }
    };
    for(const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      container.addEventListener(type, () => readerMoved = true, {passive: true, once: true});
    }

    const eventBus = new viewerLib.EventBus();
    const linkService = new viewerLib.PDFLinkService({
      eventBus,
      externalLinkTarget: viewerLib.LinkTarget.NONE,
      externalLinkRel: 'noopener noreferrer nofollow',
      ignoreDestinationZoom: true
    });
    const findController = new viewerLib.PDFFindController({eventBus, linkService});
    const pdfViewer = new viewerLib.PDFViewer({
      container,
      eventBus,
      linkService,
      findController,
      annotationMode: lib.AnnotationMode.ENABLE,
      annotationEditorMode: lib.AnnotationEditorType.DISABLE,
      imageResourcesPath: ICON_PATH
    });
    linkService.setViewer(pdfViewer);

    eventBus.on('pagesinit', () => {
      if(init.scale && init.scale > 0) {
        pdfViewer.currentScale = init.scale;
      } else {
        fitWhenSized();
      }

      restoreView().catch(() => {});

      send({type: 'ready', pages: pdfViewer.pagesCount, page: pdfViewer.currentPageNumber});
    });
    eventBus.on('scalechanging', ({scale, presetValue}: {scale: number, presetValue?: string}) => {
      send({type: 'scale', scale, auto: presetValue === 'auto'});
    });
    let pageFailed = false;
    const pageLeftOut = () => {
      if(!pageFailed) {
        pageFailed = true;
        send({type: 'pageFailed'});
      }
    };
    eventBus.on('pagerendered', ({pageNumber, error, cssTransform, isDetailView}: {pageNumber: number, error?: any, cssTransform?: boolean, isDetailView?: boolean}) => {
      // pdf.js also emits pagerendered for a CSS rescale or a detail view. Neither establishes that the page itself has been drawn.
      if(cssTransform || isDetailView) {
        return;
      } else if(!rendered && error && pageNumber !== 1) {
        pageLeftOut();
        holdView = false;
        readerMoved = true;
        pdfViewer.currentPageNumber = 1;
      } else if(!rendered) {
        rendered = true;
        send(error ? {type: 'error', message: String(error?.message || error)} : {type: 'rendered'});
      } else if(error) {
        pageLeftOut();
      }
    });
    eventBus.on('updateviewarea', ({location}: {location: PdfViewPosition & {pageNumber: number}}) => {
      if(location && (!holdView || readerMoved)) {
        send({type: 'view', page: location.pageNumber, top: location.top, left: location.left});
      }
    });
    eventBus.on('annotationlayerrendered', ({source}: {source: {div: HTMLElement}}) => {
      putIcons(source.div);
    });
    eventBus.on('pagechanging', ({pageNumber}: {pageNumber: number}) => {
      send({type: 'page', page: pageNumber});
    });
    // counts of the search asked for last: none after it closed (pdf.js tells the old count once more), none of a new query until pdf.js has answered
    // for it, and no zero while the pages are still being searched (it would read as "no results"). A match taken to is told with the first count
    // sent after it: pdf.js may take the reader to one before it has counted its page
    let query = '', counting = false, matchSelected = false;
    const sendFound = (matchesCount: PdfFindCount) => {
      send({type: 'found', query, current: matchesCount.current, total: matchesCount.total, selected: matchSelected});
      matchSelected = false;
    };
    eventBus.on('updatefindcontrolstate', ({state, matchesCount, rawQuery}: {state: number, matchesCount?: PdfFindCount, rawQuery?: string}) => {
      if(query && rawQuery === query && matchesCount && state !== viewerLib.FindState.PENDING) {
        counting = true;
        if(state === viewerLib.FindState.FOUND || state === viewerLib.FindState.WRAPPED) {
          matchSelected = true;
          readerMoved = true;
        }
        if(matchesCount.total || state === viewerLib.FindState.NOT_FOUND) {
          sendFound(matchesCount);
        }
      }
    });
    eventBus.on('updatefindmatchescount', ({matchesCount}: {matchesCount?: PdfFindCount}) => {
      if(query && counting && matchesCount?.total) {
        sendFound(matchesCount);
      }
    });

    // fitted again as the panel is resized — until the user zooms by hand — once the resize rests: a refit lays out every page. A panel of no size
    // gives only a negative fit, so the fit waits for a size
    let fitPending = false;
    const hasSize = () => container.clientWidth > 0 && container.clientHeight > 0;
    const fitWhenSized = () => {
      fitPending = !hasSize();
      if(!fitPending) {
        pdfViewer.currentScaleValue = 'auto';
        showStart();
      }
    };
    // a document opened at its start shows the room above its first page: its first fit puts the page's own top at the panel's, not where that room
    // would cut off the foot of a page fitted whole (a slide). The first fit only: a later one keeps the reader's place
    let startShown = false;
    const showStart = () => {
      const page = pdfViewer.getPageView(0)?.div;
      if(startShown || view || readerMoved || !page) {
        return;
      }

      startShown = true;

      const fitsWhole = page.offsetHeight <= container.clientHeight;
      if(!fitsWhole || page.offsetTop + page.offsetHeight <= container.clientHeight) {
        container.scrollTop = 0;
      }
    };
    let refitTimeout: number;
    new ResizeObserver(() => {
      clearTimeout(refitTimeout);
      refitTimeout = window.setTimeout(() => {
        if(!hasSize()) {
          return;
        }

        if(fitPending || pdfViewer.currentScaleValue === 'auto') {
          fitWhenSized();
        }

        if(viewPending) {
          restoreView().catch(() => {});
        }

        pdfViewer.update();
      }, 150);
    }).observe(container);

    let scrollFrame = 0;
    container.addEventListener('scroll', () => {
      if(!scrollFrame) {
        scrollFrame = requestAnimationFrame(() => {
          scrollFrame = 0;
          send({type: 'scroll'});
        });
      }
    }, {passive: true});

    const zoomBy = (scaleFactor: number, origin: [number, number], pan?: [number, number]) => {
      pdfViewer.updateScale({drawingDelay: 400, scaleFactor, origin, pan});
    };

    container.addEventListener('wheel', (e) => {
      if(!e.ctrlKey && !e.metaKey) {
        return;
      }

      e.preventDefault();
      const deltaY = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1);
      zoomBy(Math.exp(-Math.max(-25, Math.min(25, deltaY)) / 100), [e.clientX, e.clientY]);
    }, {passive: false});

    // Safari also emits gesture events for touchscreen pinches, which TouchManager already handles. Counting both would zoom twice.
    let gestureScale = 1, touches = 0;
    const countTouches = (e: Event) => touches = (e as TouchEvent).touches.length;
    for(const type of ['touchstart', 'touchend', 'touchcancel']) {
      container.addEventListener(type, countTouches, {capture: true, passive: true});
    }

    container.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      gestureScale = 1;
    }, {passive: false});
    container.addEventListener('gesturechange', (e) => {
      e.preventDefault();
      const {scale, clientX, clientY} = e as Event & {scale: number, clientX: number, clientY: number};
      if(!touches && scale > 0) {
        zoomBy(scale / gestureScale, [clientX, clientY]);
      }

      gestureScale = scale;
    }, {passive: false});
    container.addEventListener('gestureend', (e) => e.preventDefault(), {passive: false});

    new lib.TouchManager({
      container,
      isPinchingDisabled: () => false,
      onPinching: (origin: [number, number], prevDistance: number, distance: number, dx: number, dy: number) => {
        zoomBy(distance / prevDistance, origin, [dx, dy]);
      },
      onPanning: (dx: number, dy: number) => {
        pdfViewer.panBy(dx, dy);
      },
      signal: new AbortController().signal // it lives as long as the frame does
    });

    port.addEventListener('message', (e: MessageEvent<PdfHostMessage>) => {
      const message = e.data;
      if(message.type === 'find') {
        const changed = message.query !== query;
        if(changed) {
          query = message.query;
          counting = matchSelected = false;
        }

        if(!query) {
          eventBus.dispatch('findbarclose', {source: null});
          // pdf.js forgets a search waiting for a page's text when the bar closes, but not one waiting for the first page's (`if(this._resumePageIdx)`: index 0
          // reads as none), which would take the reader to its match after all: forgotten here once pdf.js has handled the close
          const finder = findController as unknown as {_firstPageCapability: {promise: Promise<void>}, _resumePageIdx: number | null, _dirtyMatch: boolean};
          // pdf.js queues both search startup and close on the first-page promise. Queue the reset there too so a pending search cannot undo it.
          finder._firstPageCapability.promise.then(() => {
            if(!query) {
              finder._resumePageIdx = null;
              finder._dirtyMatch = true;
            }
          });
          return;
        } else if(!changed && !message.again) {
          return;
        }

        // always as a step: a changed query starts at once (the app waited for the typing already), where a new search of pdf.js's own would wait again
        // and mix in the answers of the old one
        eventBus.dispatch('find', {
          source: null,
          type: 'again',
          query: message.query,
          caseSensitive: false,
          entireWord: false,
          highlightAll: true,
          findPrevious: !!message.previous,
          matchDiacritics: false
        });
      } else if(message.type === 'reveal') {
        const finder = findController as unknown as {selected: {pageIdx: number}, _scrollMatches: boolean};
        const {pageIdx} = finder.selected;
        if(query && pageIdx >= 0) {
          finder._scrollMatches = true;
          linkService.page = pageIdx + 1;
          eventBus.dispatch('updatetextlayermatches', {source: findController, pageIndex: pageIdx});
        }
      } else if(message.type === 'zoom') {
        pdfViewer[message.bigger ? 'increaseScale' : 'decreaseScale']();
      } else if(message.type === 'focus' && container.tabIndex >= 0) {
        container.focus({preventScroll: true});
      }
    });

    const loadingTask = lib.getDocument({
      data: new Uint8Array(init.data),
      BinaryDataFactory,
      useWorkerFetch: false,
      // a font the file does not carry is drawn from pdf.js's own data, through the factory: with
      // system fonts on, pdf.js names a fallback by URL in the font face, which nothing may load
      useSystemFonts: false,
      // an image over 8192 × 8192 is left out rather than decoded: a few bytes of a file can claim gigabytes, and the frame shares the app's process.
      // An A4 page scanned at 600 dpi is half of it
      maxImageSize: 8192 * 8192,
      // one drawn is kept at most 64 MiB decoded (4096 × 4096, the largest canvas Safari on iOS draws): a larger one is scaled down as it is decoded
      canvasMaxAreaInBytes: 64 * 1024 * 1024,
      cMapUrl: 'app://cmaps/',
      standardFontDataUrl: 'app://standard_fonts/',
      wasmUrl: 'app://wasm/'
    } as any);
    loadingTask.onPassword = () => {
      send({type: 'error', message: 'password', password: true});
      loadingTask.destroy();
    };

    const pdfDocument = await loadingTask.promise;
    // pdf.js shows a document over 10,000 pages one page at a time and nothing here turns them: such a file is saved rather than shown
    if(pdfDocument.numPages > 10000) {
      send({type: 'error', message: 'too many pages to scroll through'});
      await loadingTask.destroy();
      worker.terminate();
      return;
    }

    // pdf.js can log a failed page load and leave the page blank without a render error. Catch the load failure so the reader is told.
    const getPage = pdfDocument.getPage.bind(pdfDocument);
    pdfDocument.getPage = (pageNumber: number) => getPage(pageNumber).catch((err: unknown) => {
      if(pageNumber !== 1) {
        pageLeftOut();
      }

      throw err;
    });

    pdfViewer.setDocument(pdfDocument);
    linkService.setDocument(pdfDocument);
    // setDocument starts page setup asynchronously. A setup failure reaches the frame through pagesPromise.
    await pdfViewer.pagesPromise;
    pagesKnown = true;
    await restoreView();
  };

  window.addEventListener('message', function onInit(e: MessageEvent<PdfFrameInit>) {
    if(!token || e.data?.token !== token || e.data.type !== 'init' || !e.ports[0]) {
      return;
    }

    window.removeEventListener('message', onInit);
    port = e.ports[0];
    port.addEventListener('message', (e: MessageEvent<PdfHostMessage>) => {
      const message = e.data;
      if(message.type === 'theme') {
        setBackground(message.background);
        return;
      } else if(message.type !== 'asset') {
        return;
      }

      const request = assetRequests.get(message.id);
      assetRequests.delete(message.id);
      if(message.data) {
        request?.resolve(new Uint8Array(message.data));
      } else {
        request?.reject(new Error('no such file'));
      }
    });
    port.start();
    send({type: 'started'});

    start(e.data).catch((error: any) => {
      if(error?.name !== 'PasswordException') {
        send({type: 'error', message: String(error?.message || error)});
      }
    });
  });
}
