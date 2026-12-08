import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import deepEqual from '@helpers/object/deepEqual';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import windowSize from '@helpers/windowSize';
import IS_IMAGE_BITMAP_SUPPORTED from '@environment/imageBitmapSupport';
import {IS_FIREFOX} from '@environment/userAgent';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import {pinObjectURL} from '@helpers/objectUrl';
import type {MyDocument} from '@appManagers/appDocsManager';
import {chooseGiftSymbolIndex, GiftPatternSymbol, parseGiftPatternSymbols} from '@components/chat/giftPatternSymbols';
import {WALLPAPER_MAX_ASPECT} from '@helpers/files/prepareWallPaperImage';
import onCanvasRestored, {RestorableCanvas} from '@helpers/canvas/onCanvasRestored';

const SCALE_PATTERN = false;
const USE_BITMAP = IS_IMAGE_BITMAP_SUPPORTED && IS_FIREFOX;
// * A pattern is an SVG, and the browser keeps a loaded SVG picture as a whole document of its own:
// * from a thousand nodes to 24 000 for a cloud theme's pattern, tens of MB each, for as long as the
// * picture is held. What a canvas shows is drawn once, so the picture is let go this long after the
// * last drawing - a window resized or a sidebar swiped draws again and again in a row - and loaded
// * again for the next one
const PICTURE_KEEP_TIME = 5000;

type PatternSource = HTMLImageElement | ImageBitmap;
// * as tdesktop draws them
const GIFT_SYMBOL_ALPHA = .8;
const GIFT_SYMBOL_SIZE = 128;

type ChatBackgroundPatternRendererInitOptions = {
  element: HTMLElement;
  url: string,
  width: number,
  height: number,
  mask?: boolean,
  // * the gift's pattern emoji, put into the slots the gift theme's pattern marks
  giftSymbol?: MyDocument
};

/** Where the gift itself goes on a canvas, in CSS pixels. */
export type GiftPatternArea = {
  left: number,
  top: number,
  width: number,
  height: number,
  rotation: number
};

type GiftSymbols = {
  symbols: GiftPatternSymbol[],
  image: HTMLCanvasElement,
  giftIndex: number
};

export default class ChatBackgroundPatternRenderer {
  private static INSTANCES: ChatBackgroundPatternRenderer[] = [];

  // private pattern: CanvasPattern;
  // private objectUrl: string;
  private options: ChatBackgroundPatternRendererInitOptions;
  private canvases: Set<HTMLCanvasElement>;
  // private createCanvasPatternPromise: Promise<CanvasPattern>;
  // private exportCanvasPatternToImagePromise: Promise<string>;
  // * the picture, only while it is drawn from (see PICTURE_KEEP_TIME)
  private sourcePromise: Promise<PatternSource>;
  private image: HTMLImageElement;
  private imageBitmap: ImageBitmap;
  private releaseTimeout: number;
  // * what each canvas was drawn at, so a resize that changes nothing loads nothing
  private drawnAt: WeakMap<HTMLCanvasElement, string>;
  private redrawId = 0;
  private unpinUrl: () => void;
  private giftSymbolsPromise: Promise<void>;
  private giftSymbols: GiftSymbols;
  private giftSymbolsMiddlewareHelper: ReturnType<typeof getMiddleware>;
  private giftAreaListeners: Map<HTMLCanvasElement, (area: GiftPatternArea | undefined) => void>;
  private stopRestoring: Map<RestorableCanvas, () => void>;

  constructor() {
    this.canvases = new Set();
    this.giftAreaListeners = new Map();
    this.drawnAt = new WeakMap();
    this.stopRestoring = new Map();
  }

  public static getInstance(options: ChatBackgroundPatternRendererInitOptions) {
    let instance = this.INSTANCES.find((instance) => {
      return instance.options.element === options.element && deepEqual(instance.options, options, ['element']);
    });

    if(!instance) {
      instance = new ChatBackgroundPatternRenderer();
      instance.init(options);
      // * the picture is loaded again from this URL long after the first drawing
      instance.unpinUrl = pinObjectURL(options.url);
      this.INSTANCES.push(instance);
    }

    return instance;
  }

  public init(options: ChatBackgroundPatternRendererInitOptions) {
    // if(this.options) {
    //   if(this.options.width !== options.width || this.options.height !== options.height) {
    //     this.createCanvasPatternPromise =
    //       this.pattern =
    //       this.exportCanvasPatternToImagePromise =
    //       undefined;
    //   }
    // }

    this.options = options;
  }

  public renderToCanvas(canvas: HTMLCanvasElement) {
    // return this.createCanvasPattern(canvas).then(() => {
    // return this.fillCanvas(canvas);
    // });

    // * the gift's symbols come later, drawn over again once they are here: their download must not
    // * hold up the chat the background belongs to
    this.loadGiftSymbols();
    return this.acquireSource().then((source) => {
      this.fillCanvas(canvas, source);
      this.scheduleRelease();
    });
  }

  /** Tells where the gift goes on `canvas` after every render of it. */
  public setGiftAreaListener(canvas: HTMLCanvasElement, listener: (area: GiftPatternArea | undefined) => void) {
    this.giftAreaListeners.set(canvas, listener);
  }

  private loadGiftSymbols() {
    const {giftSymbol, url} = this.options;
    if(!giftSymbol || this.giftSymbolsPromise) {
      return;
    }

    const middlewareHelper = this.giftSymbolsMiddlewareHelper = getMiddleware();
    const middleware = middlewareHelper.get();
    const symbolsPromise = fetch(url).then((response) => response.text()).then(parseGiftPatternSymbols);
    // * the symbol painted black, the colour of the pattern itself
    const imagePromise = import('@components/wrappers/emojiPattern').then(({default: wrapEmojiPattern}) => {
      return wrapEmojiPattern({
        docId: giftSymbol,
        middleware,
        color: '#000000',
        positions: [[0, 0, GIFT_SYMBOL_SIZE, 1]],
        canvasWidth: GIFT_SYMBOL_SIZE,
        canvasHeight: GIFT_SYMBOL_SIZE,
        emojiSize: GIFT_SYMBOL_SIZE
      });
    });

    this.giftSymbolsPromise = Promise.all([symbolsPromise, imagePromise]).then(([symbols, image]) => {
      if(!middleware() || !symbols.length || !image) {
        return;
      }

      this.giftSymbols = {symbols, image, giftIndex: chooseGiftSymbolIndex(symbols)};
      // * it is drawn from, so a lost GPU empties the pattern drawn after it: drawn again once it is back
      this.restoreOnLoss(image);
      return this.redrawAll(true);
    }).catch(noop);
  }

  /** The picture to draw from, loaded again if it was let go; keep it till `scheduleRelease`. */
  private acquireSource() {
    clearTimeout(this.releaseTimeout);
    this.releaseTimeout = undefined;
    if(this.sourcePromise) return this.sourcePromise;

    const img = this.image = document.createElement('img');
    img.crossOrigin = 'anonymous';
    const promise: Promise<PatternSource> = this.sourcePromise = renderImageFromUrlPromise(img, this.options.url, false).then(() => {
      // * it does not throw on a picture that failed to load - and a broken one throws where it is drawn
      if(!img.naturalWidth) {
        throw new Error('pattern is not loaded');
      }

      if(!IS_IMAGE_BITMAP_SUPPORTED || !USE_BITMAP) {
        return img;
      }

      return createImageBitmap(img, {
        resizeWidth: 1440,
        resizeHeight: 2960
      }).then((imageBitmap) => {
        // * let go while it was made
        if(this.sourcePromise !== promise) {
          imageBitmap.close();
          throw new Error('pattern is let go');
        }

        // * drawn from the bitmap from now on
        this.imageBitmap = imageBitmap;
        clearMediaElementSource(img);
        this.image = undefined;
        return imageBitmap;
      });
    });

    // * the next drawing tries again
    promise.catch(() => {
      if(this.sourcePromise === promise) {
        this.releaseSource();
      }
    });

    return promise;
  }

  /** Lets the picture go once nothing has drawn from it for a while. */
  private scheduleRelease() {
    clearTimeout(this.releaseTimeout);
    this.releaseTimeout = window.setTimeout(() => this.releaseSource(), PICTURE_KEEP_TIME);
  }

  private releaseSource() {
    clearTimeout(this.releaseTimeout);
    this.releaseTimeout = undefined;
    this.sourcePromise = undefined;
    this.imageBitmap?.close();
    this.imageBitmap = undefined;
    this.image && clearMediaElementSource(this.image);
    this.image = undefined;
  }

  private getDevicePixelRatio() {
    return Math.min(2, window.devicePixelRatio);
  }

  private getPatternHeight(dpr: number) {
    // let patternHeight = 1480 * canvas.dpr;
    // if(+canvas.dataset.originalHeight !== height) patternHeight *= .6875;
    return (500 + (windowSize.height / 2.5)) * dpr;
  }

  /** What a canvas drawn now would be drawn at. */
  private getDrawnAt() {
    const dpr = this.getDevicePixelRatio();
    return [this.options.width * dpr, this.options.height * dpr, this.getPatternHeight(dpr)].join(',');
  }

  /**
   * Every canvas sized and drawn anew - only once the picture is there: resizing clears a canvas, so
   * until then it keeps what it shows, stretched to its box.
   */
  private redrawAll(force?: boolean) {
    const drawnAt = this.getDrawnAt();
    const canvases = [...this.canvases];
    if(!canvases.length || (!force && canvases.every((canvas) => this.drawnAt.get(canvas) === drawnAt))) {
      return Promise.resolve();
    }

    const redrawId = ++this.redrawId;
    return this.acquireSource().then((source) => {
      // * a later one draws with what is newer
      if(redrawId !== this.redrawId) {
        return;
      }

      for(const canvas of this.canvases) {
        this.fillCanvas(canvas, source);
      }

      this.scheduleRelease();
    });
  }

  /* private createCanvasPattern(canvas: HTMLCanvasElement) {
    if(this.createCanvasPatternPromise) return this.createCanvasPatternPromise;
    return this.createCanvasPatternPromise = this.renderImageFromUrl(this.options.url).then((img) => {
      let createPatternFrom: HTMLImageElement | HTMLCanvasElement;
      if(IS_SAFARI) {
        const canvas = createPatternFrom = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      } else {
        createPatternFrom = img;
      }

      const perf = performance.now();
      this.pattern = canvas.getContext('2d').createPattern(createPatternFrom, 'repeat-x');
      console.warn('creating pattern time:', performance.now() - perf);

      return this.pattern;
    });
  }

  public exportCanvasPatternToImage(canvas: HTMLCanvasElement) {
    if(this.exportCanvasPatternToImagePromise) return this.exportCanvasPatternToImagePromise;
    return this.exportCanvasPatternToImagePromise = new Promise<string>((resolve) => {
      canvas.toBlob((blob) => {
        const newUrl = this.objectUrl = URL.createObjectURL(blob);
        resolve(newUrl);
      }, 'image/png');
    });
  } */

  /** Draws every canvas again once `canvas` (one of them, or the gift's symbol) is back after a lost GPU. */
  private restoreOnLoss(canvas: RestorableCanvas) {
    this.stopRestoring.set(canvas, onCanvasRestored([canvas], () => {
      // * none shows what it was drawn at now: a drawing that fails (the picture not loaded again) is done by the next
      // * resize. The canvases come back one by one, and the last one's drawing is the one done
      this.canvases.forEach((drawn) => this.drawnAt.delete(drawn));
      this.redrawAll(true).catch(noop);
    }));
  }

  public cleanup(canvas: HTMLCanvasElement) {
    this.canvases.delete(canvas);
    this.giftAreaListeners.delete(canvas);
    this.stopRestoring.get(canvas)?.();
    this.stopRestoring.delete(canvas);

    if(!this.canvases.size) {
      indexOfAndSplice(ChatBackgroundPatternRenderer.INSTANCES, this);
      this.stopRestoring.forEach((stop) => stop());
      this.stopRestoring.clear();

      this.releaseSource();
      this.unpinUrl?.();
      this.giftSymbolsMiddlewareHelper?.destroy();
      // if(this.objectUrl) {
      //   URL.revokeObjectURL(this.objectUrl);
      // }
    }
  }

  /** Sizes the canvas anew - which clears it - and draws the pattern on it. */
  private fillCanvas(canvas: HTMLCanvasElement, source: PatternSource) {
    // * sized here, right before drawing: the options may have changed since it was made
    this.setCanvasDimensions(canvas);
    const context = canvas.getContext('2d');
    const {width, height} = canvas;
    // const perf = performance.now();
    // if(context.fillStyle instanceof CanvasPattern) {
    //   context.clearRect(0, 0, width, height);
    // }

    let imageWidth = source.width, imageHeight = source.height;
    const patternHeight = this.getPatternHeight(canvas.dpr);
    const ratio = patternHeight / imageHeight;
    // * a row is filled tile by tile, so a tile is never narrower than a wallpaper's picture may be: a pattern of
    // * no width would never fill one
    imageWidth = Math.max(imageWidth * ratio, patternHeight / WALLPAPER_MAX_ASPECT);
    imageHeight = patternHeight;

    if(this.options.mask) {
      context.fillStyle = '#000';
      context.fillRect(0, 0, width, height);
      context.globalCompositeOperation = 'destination-out';
    } else {
      context.globalCompositeOperation = 'source-over';
    }

    const centerY = (height - imageHeight) / 2;
    const giftSymbols = this.giftSymbols;
    // * the gift goes into its slot of the tile in the middle, the symbol everywhere else
    const giftColumn = Math.floor(width / 2 / imageWidth);
    let giftArea: GiftPatternArea;
    const drawSymbols = (column: number, y: number) => {
      const x = column * imageWidth;
      giftSymbols.symbols.forEach((symbol, idx) => {
        const symbolWidth = symbol.width * imageWidth;
        const symbolHeight = symbol.height * imageHeight;
        const left = x + symbol.x * imageWidth;
        const top = y + symbol.y * imageHeight;
        if(idx === giftSymbols.giftIndex && column === giftColumn && y === centerY) {
          const dpr = canvas.dpr || 1;
          giftArea = {
            left: left / dpr,
            top: top / dpr,
            width: symbolWidth / dpr,
            height: symbolHeight / dpr,
            rotation: symbol.rotation
          };
          return;
        }

        context.save();
        context.translate(left + symbolWidth / 2, top + symbolHeight / 2);
        context.rotate(symbol.rotation * Math.PI / 180);
        context.globalAlpha = GIFT_SYMBOL_ALPHA;
        context.drawImage(giftSymbols.image, -symbolWidth / 2, -symbolHeight / 2, symbolWidth, symbolHeight);
        context.restore();
      });
    };

    const d = (y: number) => {
      for(let column = 0, x = 0; x < width; x = ++column * imageWidth) {
        context.drawImage(source, x, y, imageWidth, imageHeight);
        giftSymbols && drawSymbols(column, y);
      }
    };

    d(centerY);

    if(centerY > 0) {
      let topY = centerY;
      do {
        d(topY -= imageHeight);
      } while(topY >= 0);
    }

    const endY = height - 1;
    for(let bottomY = centerY + imageHeight; bottomY < endY; bottomY += imageHeight) {
      d(bottomY);
    }

    this.giftAreaListeners.get(canvas)?.(giftArea);
    // * sized above, so this is what it was drawn at
    this.drawnAt.set(canvas, this.getDrawnAt());

    // for(let x = 0; x < width; x += imageWidth) {
    //   for(let y = 0; y < height; y += imageHeight) {
    //     context.drawImage(img, x, y, imageWidth, imageHeight);
    //   }
    // }
    // context.fillStyle = this.pattern;
    // context.fillRect(0, 0, width, height);
    // console.warn('fill canvas time', performance.now() - perf);
  }

  private setCanvasDimensions(canvas: HTMLCanvasElement) {
    const devicePixelRatio = this.getDevicePixelRatio();
    const width = this.options.width * devicePixelRatio;
    let height = this.options.height * devicePixelRatio;

    canvas.dpr = devicePixelRatio;
    canvas.dataset.originalHeight = '' + height;
    if(mediaSizes.activeScreen === ScreenSize.large && SCALE_PATTERN) height *= 1.5;
    canvas.width = width;
    canvas.height = height;
  }

  public createCanvas() {
    const canvas = document.createElement('canvas');
    this.canvases.add(canvas);
    this.setCanvasDimensions(canvas);
    this.restoreOnLoss(canvas);
    return canvas;
  }

  public resize(width: number, height: number) {
    this.init({
      ...this.options,
      width,
      height
    });

    // * one that cannot load the picture again keeps what it shows
    return this.redrawAll().catch(noop);
  }

  public static resizeInstancesOf(element: HTMLElement) {
    const toResize = this.INSTANCES.filter(instance => instance.options.element === element);

    const rect = element.getBoundingClientRect();

    return Promise.all(toResize.map((instance) => instance.resize(rect.width, rect.height)));
  }

  /* public setResizeMode(resizing: boolean) {
    const canvases = Array.from(this.canvases);
    const canvas = canvases[canvases.length - 1];
    canvas.style.display = resizing ? 'none' : '';
    const img = this.img;
    img.style.display = resizing ? '' : 'none';

    return {img, canvas};
  } */
}
