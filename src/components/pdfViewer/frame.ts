/*
 * The PDF viewer that runs INSIDE the sandboxed frame (jail.ts): an opaque origin with no network,
 * no storage and nothing of the app's. It renders with pdf.js's own viewer components, without the
 * editor and without form fields: text selection, search, links and zoom are all it does. Zoom
 * is a pinch (a trackpad's comes as ctrl + wheel) or a step from the page's menu; the keyboard's
 * Ctrl/Cmd +, − and 0 stay the browser's own.
 *
 * It reaches the frame as source text — `(${pdfFrameMain})()` in an inline script — so its body
 * must stand on its own:
 *   - nothing from the module scope (no constants, no imported values: `import type` only);
 *   - no `import()` and no `import.meta` (the dev server rewrites both through its own helpers);
 *   - no class fields or private members (the es2020 build lowers them through helpers).
 * `src/tests/pdfViewerFrame.test.ts` holds it to that.
 */
import type * as PdfjsLib from 'pdfjs-dist';
import type * as PdfjsViewer from 'pdfjs-dist/web/pdf_viewer.mjs';
import type {PdfAssetKind, PdfFindCount, PdfFrameInit, PdfFrameMessage, PdfHostMessage, PdfViewPosition} from '@components/pdfViewer/protocol';

export default function pdfFrameMain() {
  // only the app may start the conversation: the token it wrote into this markup is what tells its `init`
  const token = document.querySelector<HTMLMetaElement>('meta[name="viewer-token"]')?.content;
  let port: MessagePort;
  let lastAssetId = 0;
  const assetRequests = new Map<number, {resolve: (data: Uint8Array) => void, reject: (error: Error) => void}>();

  const send = (message: PdfFrameMessage) => {
    port.postMessage(message);
  };

  // Nothing in the frame follows a link by itself. Every activation of an anchor — a click, a
  // middle click, Enter, or a script's own `a.click()` — is cancelled first of all: WebKit starts
  // connecting to a link's host as the navigation begins, before the sandbox refuses it. A link
  // the user pressed goes to the app, which asks before it opens it, the way a masked link in a
  // message does: the words on the page say nothing about where they lead. Links within the
  // document (`#…`) are pdf.js's own, and still reach its handlers.
  const onLinkActivation = (e: MouseEvent) => {
    const anchor = (e.target as Element).closest?.('a, area');
    if(!anchor) {
      return;
    }

    e.preventDefault();
    // * pdf.js's own: a destination in the document (`#…`), or an action of its own (the next page, a layer) with an
    // * empty href and a handler of its own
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

  // pdf.js copies a Select All (its hidden element in the selection) by the clipboard API, which a sandboxed frame is
  // not allowed: the browser's own copy of what is selected is let through instead (the pages' text drawn so far)
  window.addEventListener('copy', (e) => {
    const hiddenCopyElement = document.getElementById('hiddenCopyElement');
    if(hiddenCopyElement && document.getSelection()?.containsNode(hiddenCopyElement)) {
      e.stopPropagation();
    }
  }, true);

  // a key pressed here never reaches the app's window: Escape, which nothing here takes, is the app's (its back)
  // * (not one a note pinned open takes, in it or on what opened it: pdf.js closes it by Escape and lets the key go on.
  // * The note shown is noted as the key comes down, and it took the key if it is hidden once pdf.js has had it — one
  // * only hovered over, which pdf.js leaves, does not)
  let noteAtEscape: HTMLElement;
  const shownNoteOf = (target: Element): HTMLElement => {
    const note = target.closest?.('.popupAnnotation') as HTMLElement;
    if(note) {
      return note.hidden ? undefined : note;
    }

    // * what opens a note names it among those a shown note's aria-controls lists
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

    // a note on a page is marked by an icon pdf.js names by URL, which the frame cannot load: the app hands each one
    // over, put in as a blob once the page's notes are laid out
    const ICON_PATH = 'app://images/';
    const icons = new Map<string, Promise<string>>();
    const putIcons = (pageDiv: HTMLElement) => {
      pageDiv.querySelectorAll<HTMLImageElement>(`.annotationLayer img[src^="${ICON_PATH}"]`).forEach((image) => {
        const filename = image.getAttribute('src').slice(ICON_PATH.length);
        let url = icons.get(filename);
        if(!url) {
          icons.set(filename, url = requestAsset('imageResourcesPath', filename).then((data) => toBlobUrl(data as BlobPart, 'image/svg+xml')));
        }

        url.then((blobUrl) => image.src = blobUrl, () => image.removeAttribute('src'));
      });
    };

    // a classic worker: see `toClassicWorker` in assets.ts. One that does not start leaves pdf.js waiting for it, so it
    // is the error that tells; once the document is shown its errors are pdf.js's own to handle
    let rendered = false;
    const worker = new Worker(toBlobUrl(init.worker, 'text/javascript'));
    // * an image left out for its size, or one that could not be decoded (assets.ts's worker prelude tells): told to the
    // * app once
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

    // what the worker would fetch itself (character maps, the 14 standard fonts, the JBIG2 and
    // JPEG 2000 decoders) comes from the app instead. ICC colour profiles are fetched synchronously
    // by the worker, which no message can answer: without `useWorkerFetch` pdf.js turns them off
    // and falls back to each colour space's alternate.
    class BinaryDataFactory {
      fetch({kind, filename}: {kind: PdfAssetKind, filename: string}) {
        return requestAsset(kind, filename);
      }
    }

    const container = document.getElementById('viewerContainer') as HTMLDivElement;
    if(init.a11y) {
      // a stop to scroll from with the keyboard, the way pdf.js's own viewer has it
      container.tabIndex = 0;
    }

    // * where the reader was: the very point they had at the top left, at the zoom set first. Put as the pages are laid
    // * out first, all of the first one's size, and once more when their own sizes are known (a page of another size or
    // * turn moves what comes after it), unless the reader has moved by then
    const {view} = init;
    // * (where pdf.js is meanwhile — page 1 at the zoom set — is not told to the app as the reader's place: it would
    // * take the saved one's place, before it is put back, with the pages' own sizes known)
    let readerMoved = false, viewPending = false, holdView = !!view, pagesKnown = false;
    const restoreView = async() => {
      if(!view || readerMoved) {
        return;
      }

      // * a panel of no size (its tab not shown when the frame loaded again) has no place to scroll to: once it has one
      viewPending = !hasSize();
      if(viewPending) {
        return;
      }

      // * the page's own size and turn (a long document lays its pages out lazily, all of the first one's at first)
      const pageView = pdfViewer.getPageView(view.page - 1);
      if(pageView && !pageView.pdfPage) {
        const pdfPage = await pdfViewer.pdfDocument.getPage(view.page).catch((): undefined => undefined);
        if(!pdfPage) {
          // * a page that does not load (told already): its place is not put back, the rest of the file stays readable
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
      annotationMode: lib.AnnotationMode.ENABLE, // form fields drawn as they are, never as inputs
      annotationEditorMode: lib.AnnotationEditorType.DISABLE,
      imageResourcesPath: ICON_PATH
    });
    linkService.setViewer(pdfViewer);

    // fitted the way pdf.js's own viewer opens a file: a portrait page to the width, though no larger than
    // 125%, a landscape one (a slide) whole
    eventBus.on('pagesinit', () => {
      if(init.scale > 0) {
        pdfViewer.currentScale = init.scale;
      } else {
        fitWhenSized();
      }

      restoreView().catch(() => {}); // * (a page that does not load keeps the place pdf.js gave it)

      send({type: 'ready', pages: pdfViewer.pagesCount, page: pdfViewer.currentPageNumber});
    });
    eventBus.on('scalechanging', ({scale, presetValue}: {scale: number, presetValue?: string}) => {
      send({type: 'scale', scale, auto: presetValue === 'auto'});
    });
    // the first page tells whether the file can be shown at all; a later one that fails is told once (pdf.js leaves it
    // blank, which would pass for a page of the file)
    let pageFailed = false;
    const pageLeftOut = () => {
      if(!pageFailed) {
        pageFailed = true;
        send({type: 'pageFailed'});
      }
    };
    eventBus.on('pagerendered', ({pageNumber, error, cssTransform, isDetailView}: {pageNumber: number, error?: any, cssTransform?: boolean, isDetailView?: boolean}) => {
      // * (a page only scaled by CSS meanwhile, or its detail drawn over it, is no page drawn: as pdf.js's own viewer has it)
      if(cssTransform || isDetailView) {
        return;
      } else if(!rendered && error && pageNumber !== 1) {
        // * a later page first (the place put back after a reload) that fails: told, and the file tried on its first one —
        // * the place not put back again after (readerMoved: as if the reader had gone there)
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
    // * the counts of the search asked for last: none after the search closed (pdf.js tells the old count once more as
    // * it closes); none of a new query until pdf.js has answered for it (it searches after a wait of its own, and the
    // * counts it tells meanwhile are partly the old query's); and no zero while the pages are still being searched,
    // * which would read as "no results"
    // * (a match taken to — as against a count of the pages searched since — is told with the first count sent after
    // * it: pdf.js may take the reader to one before it has counted its page)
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
          // * the search took the reader to its match: where they were before the frame loaded is not put back over it
          // * (one that finds nothing moves nobody, and the place is still put back)
          readerMoved = true;
        }
        // * a match found can come before the page it is on is counted: no zero but pdf.js's "not found"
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

    // fitted again as the panel is resized too — until the user zooms by hand — once the resize rests: a refit lays out
    // every page, too much for each step of a drag
    // * a panel of no size (its tab not shown) gives no fit but a negative one: the fit waits for a size
    let fitPending = false;
    const hasSize = () => container.clientWidth > 0 && container.clientHeight > 0;
    const fitWhenSized = () => {
      fitPending = !hasSize();
      if(!fitPending) {
        pdfViewer.currentScaleValue = 'auto';
        showStart();
      }
    };
    // * a document opened at its start shows the room above its first page, as it does below its last one: its first fit
    // * puts the page's own top at the panel's. Not where that room would cut off the foot of a page fitted whole (a
    // * slide). The first fit only: a later one keeps the reader's place (a scrollbar dragged tells of no pointer)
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

        pdfViewer.update(); // * the pages come into view by the resize itself are drawn, as a scroll would draw them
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

    // a gesture's zoom about the point it is made at (and the move of that point, a pinch's), drawn anew once it rests
    const zoomBy = (scaleFactor: number, origin: [number, number], pan?: [number, number]) => {
      pdfViewer.updateScale({drawingDelay: 400, scaleFactor, origin, pan});
    };

    // a pinch on a trackpad arrives as ctrl + wheel, a mouse wheel with ctrl held too
    container.addEventListener('wheel', (e) => {
      if(!e.ctrlKey && !e.metaKey) {
        return;
      }

      e.preventDefault();
      const deltaY = e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1);
      zoomBy(Math.exp(-Math.max(-25, Math.min(25, deltaY)) / 100), [e.clientX, e.clientY]);
    }, {passive: false});

    // and in Safari as WebKit's gesture events, the scale since the gesture began: one made with fingers on a touch
    // screen, which fires them as well, is the TouchManager's below
    let gestureScale = 1, touches = 0;
    const countTouches = (e: Event) => touches = (e as TouchEvent).touches.length;
    for(const type of ['touchstart', 'touchend', 'touchcancel']) {
      container.addEventListener(type, countTouches, {capture: true, passive: true});
    }

    container.addEventListener('gesturestart', (e) => {
      e.preventDefault(); // * not the page's own zoom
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
      // * two fingers moved together, apart by as much as before: the page goes with them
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
          // pdf.js forgets a search still waiting for a page's text when the bar closes, but not one waiting for the first
          // page's (`if(this._resumePageIdx)`: its index, 0, reads as none), which would take the reader to its match
          // after all. Forgotten here as pdf.js does for the others, once it has handled the close — after the search's
          // own start, which may still be on its way (both wait for the same promise first)
          const finder = findController as unknown as {_firstPageCapability: {promise: Promise<void>}, _resumePageIdx: number, _dirtyMatch: boolean};
          finder._firstPageCapability.promise.then(() => {
            if(!query) {
              finder._resumePageIdx = null;
              finder._dirtyMatch = true;
            }
          });
          return;
        } else if(!changed && !message.again) {
          return; // * the search there is: nothing to step
        }

        // * always as a step: a changed query then starts at once (the app waited for the typing already), where a new
        // * search of pdf.js's own would wait again, and the answers of the old one counted meanwhile would mix in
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
        // * the match selected while the document could not be laid out (its tab not shown), gone to now, as pdf.js goes
        // * to one: to its page, and onto the match once that page's text is drawn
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
      // an image larger than 8192 × 8192 is left out rather than decoded: a few bytes of a file can claim one of
      // gigabytes, and the frame shares the app's process, which running out of memory would close as well.
      // An A4 page scanned at 600 dpi is half of it
      maxImageSize: 8192 * 8192,
      // and one drawn is kept at most 64 MiB decoded (4096 × 4096, the largest canvas Safari on iOS draws): a larger one is
      // scaled down by pdf.js as it is decoded, so a scan of many pages within the file's 40 MB does not hold gigabytes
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
    // * pdf.js shows a document of over 10,000 pages one page at a time (its PagesCountLimit), and nothing here turns
    // * them: such a file is saved rather than shown, and let go of before a view of it is built
    if(pdfDocument.numPages > 10000) {
      send({type: 'error', message: 'too many pages to scroll through'});
      await loadingTask.destroy();
      worker.terminate();
      return;
    }

    // * a page pdf.js cannot load is left blank and only logged: told as one it fails to draw is (the first one fails the
    // * whole file, through pagesPromise below)
    const getPage = pdfDocument.getPage.bind(pdfDocument);
    pdfDocument.getPage = (pageNumber: number) => getPage(pageNumber).catch((err: unknown) => {
      if(pageNumber !== 1) {
        pageLeftOut();
      }

      throw err;
    });

    pdfViewer.setDocument(pdfDocument);
    linkService.setDocument(pdfDocument);
    // a document whose pages cannot be set up fails here, not above: setDocument keeps it to itself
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
      // * from the start: a theme changed while the code still loads is not lost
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
