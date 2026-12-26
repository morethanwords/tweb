import {Component, createEffect, createSignal, on, onCleanup, onMount, untrack} from 'solid-js';
import {hotRef} from '@helpers/hotModule';
import {render} from 'solid-js/web';

import {Theme, WallPaper} from '@layer';
import themeControllerSingleton, {ThemeController} from '@helpers/themeController';
import {getColorsFromWallPaper} from '@helpers/color';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import cachePattern from '@components/chat/bubbles/cachePattern';
import {IS_CHROMIUM} from '@environment/userAgent';
import ChatBackgroundPatternRenderer, {GiftPatternArea} from '@components/chat/patternRenderer';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import appDownloadManager from '@lib/appDownloadManager';
import renderImageFromUrl from '@helpers/dom/renderImageFromUrl';
import {averageColorFromImage} from '@helpers/averageColor';
import highlightingColor from '@helpers/highlightingColor';
import {isObjectURL} from '@helpers/objectUrlUtils';
import rootScope from '@lib/rootScope';
import windowSize from '@helpers/windowSize';
import {logger, LogTypes} from '@lib/logger';
import {MOUNT_CLASS_TO} from '@config/debug';
import {DEFAULT_BACKGROUND_SLUG} from '@config/app';
import {ReadingManagers} from '@lib/managers';
import {AppTheme} from '@config/state';
import {getMiddleware} from '@helpers/middleware';
import type {MyDocument} from '@appManagers/appDocsManager';
import getUniqueGiftAttributes from '@appManagers/utils/gifts/getUniqueGiftAttributes';
import {getChatBackgroundFromFullPeer, getGiftChatTheme} from '@components/chat/chatTheme';
import classNames from '@helpers/string/classNames';
import noop from '@helpers/noop';
import liteMode from '@helpers/liteMode';
import {placeCoverAtMiddle} from '@helpers/canvas/getCoverCrop';

import styles from '@components/chat/bubbles/chatBackground.module.scss';

export type ChatBackgroundTheme = AppTheme | Theme;

export type ChatBackgroundTransition = 'auto' | 'instant' | 'fade' | 'crossfade-forwards' | 'crossfade-backwards';

export type ActiveBackgroundMeta = {
  /** The raw gradient stays at full brightness while the mask darkens the chat: mirror consumers must darken their copy to match. */
  isDarkMaskPattern: boolean;
};

export type ChatBackgroundProps = {
  theme?: ChatBackgroundTheme;
  wallPaper?: WallPaper;
  peerId?: PeerId;
  transition?: ChatBackgroundTransition;
  class?: string;
  themeController?: ThemeController;
  managers?: ReadingManagers;
  /** Defaults to the window size; previews pass their tile size to avoid a window-sized canvas. */
  width?: number;
  height?: number;
  gradientRendererRef?: (value: ChatBackgroundGradientRenderer | undefined, meta?: ActiveBackgroundMeta) => void;
  onHighlightColor?: (hsla: string) => void;
  onCachedStatus?: (cached: boolean) => void;
  onReady?: () => void;
  /** The background is on screen: with `deferReveal` that comes after `onReady`, or never. */
  onRevealed?: () => void;
  // The gradient may paint before the pattern download, but onReady still waits for the pattern.
  colorsFirst?: boolean;
  /** The caller invokes `reveal()` synchronously (with the bubble mount); `onReady` fires once staging is complete. Called with a no-op `reveal` when the bg is unchanged. */
  deferReveal?: (reveal: () => void) => void;
};

type ResolvedBackground = {
  theme: ChatBackgroundTheme;
  wallPaper: WallPaper;
};

type Slot = {
  el: HTMLElement;
  appliedTheme?: ChatBackgroundTheme;
  appliedWallPaper?: WallPaper;
  gradientRenderer?: ChatBackgroundGradientRenderer;
  patternRenderer?: ChatBackgroundPatternRenderer;
  gradientCanvas?: HTMLCanvasElement;
  patternCanvas?: HTMLCanvasElement;
  image?: HTMLImageElement;
  colorsOnly?: boolean;
  giftModel?: GiftModel;
};

type GiftModel = {
  el: HTMLElement,
  dispose: () => void
};

type BuiltContent = {
  resolved: ResolvedBackground;
  isPattern: boolean;
  isDarkPattern: boolean;
  isTinted: boolean;
  patternRenderer?: ChatBackgroundPatternRenderer;
  patternCanvas?: HTMLCanvasElement;
  gradientRenderer?: ChatBackgroundGradientRenderer;
  gradientCanvas?: HTMLCanvasElement;
  image?: HTMLImageElement;
  giftModel?: GiftModel;
  readyPromise: Promise<void>;
};

const FADE_TRANSITION_CLASSES = [
  styles.SlotFade,
  styles.SlotCrossfadeForwards,
  styles.SlotCrossfadeBackwards
];

const log = logger('CHAT-BG', LogTypes.Log | LogTypes.Warn | LogTypes.Error);

async function resolveFromPeer(
  peerId: PeerId,
  managers: ReadingManagers
): Promise<{theme?: ChatBackgroundTheme, wallPaper?: WallPaper}> {
  if(!peerId.isUser()) return {};
  const full = await managers.appProfileManager.getCachedFullUser(peerId.toUserId());
  return getChatBackgroundFromFullPeer(full, untrack(() => themeControllerSingleton.isNight()));
}

function resolveBackgroundSync(
  options: {theme?: ChatBackgroundTheme, wallPaper?: WallPaper},
  themeController: ThemeController
): ResolvedBackground {
  // `untrack`: a dependency on appSettings here would re-render the bg before switchTheme's view transition starts and paint the new wallpaper into the old snapshot
  return untrack(() => {
    const globalTheme = themeController.getTheme();
    const theme = options.theme ?? globalTheme;
    const wallPaper = options.wallPaper ?? themeController.getThemeWallpaper(theme);
    return {theme, wallPaper};
  });
}

function getWallPaperUrl(
  wallPaper: WallPaper,
  managers: ReadingManagers | undefined
): {urlOrPromise: string | Promise<string> | undefined, isColorOnly: boolean} {
  const colors = getColorsFromWallPaper(wallPaper);
  const slug = (wallPaper as WallPaper.wallPaper)?.slug;
  const isColorOnly = !!colors && !slug && !wallPaper.settings?.intensity;

  if(isColorOnly || !slug) {
    return {urlOrPromise: undefined, isColorOnly};
  }

  // The default pattern ships with the app so auth screens can draw it before managers exist.
  if(slug === DEFAULT_BACKGROUND_SLUG) {
    return {urlOrPromise: 'assets/img/pattern.svg', isColorOnly};
  }

  const settings = wallPaper.settings;
  const urlOrPromise = ChatBackgroundStore.getBackground({
    slug,
    canDownload: !!managers,
    managers,
    appDownloadManager,
    blur: settings && settings.pFlags.blur
  });

  return {urlOrPromise, isColorOnly};
}

function createGiftModel(
  patternRenderer: ChatBackgroundPatternRenderer,
  patternCanvas: HTMLCanvasElement,
  doc: MyDocument
): GiftModel {
  const el = document.createElement('div');
  el.classList.add(styles.GiftModel);
  const middlewareHelper = getMiddleware();
  let size: number | undefined, area: GiftPatternArea | undefined, shown: {width: number, height: number} | undefined;
  // the canvas is drawn at window size and cover-fitted, which a smaller preview crops: the model goes where its slot is shown
  const place = () => {
    if(!area || !shown?.width || size === undefined) {
      return;
    }

    const dpr = patternCanvas.dpr || 1;
    const drawnWidth = patternCanvas.width / dpr, drawnHeight = patternCanvas.height / dpr;
    const placed = placeCoverAtMiddle(drawnWidth, drawnHeight, shown.width, shown.height);
    const scale = placed.scale;
    const centerX = placed.x + (area.left + area.width / 2) * scale;
    const centerY = placed.y + (area.top + area.height / 2) * scale;
    el.style.transform = `translate(${centerX - size / 2}px, ${centerY - size / 2}px) rotate(${area.rotation}deg) scale(${area.width * scale / size})`;
  };

  const resizeObserver = new ResizeObserver(([entry]) => {
    shown = {width: entry.contentRect.width, height: entry.contentRect.height};
    place();
  });
  resizeObserver.observe(patternCanvas);

  patternRenderer.setDrawListener(patternCanvas, (newArea) => {
    el.classList.toggle('hide', !newArea);
    area = newArea;
    if(!area) {
      return;
    }

    if(size === undefined) {
      const stickerSize = size = Math.round(area.width);
      el.style.width = el.style.height = stickerSize + 'px';
      const middleware = middlewareHelper.get();
      import('@components/wrappers/sticker').then(({default: wrapSticker}) => {
        if(!middleware()) return;
        return wrapSticker({
          doc,
          div: el,
          middleware,
          width: stickerSize,
          height: stickerSize,
          play: true,
          loop: false,
          group: 'none',
          liteModeKey: 'stickers_chat'
        });
      });
    }

    place();
  });

  return {
    el,
    dispose: () => {
      resizeObserver.disconnect();
      middlewareHelper.destroy();
    }
  };
}

function buildContent(
  layer: HTMLElement,
  resolved: ResolvedBackground,
  url: string | undefined,
  width: number,
  height: number
): BuiltContent {
  const {wallPaper} = resolved;
  const giftTheme = getGiftChatTheme(resolved.theme);
  const gift = giftTheme?.theme_settings.some((themeSettings) => themeSettings.wallpaper?.id === wallPaper?.id) ?
    giftTheme.gift :
    undefined;
  const giftAttributes = gift?._ === 'starGiftUnique' ? getUniqueGiftAttributes(gift) : undefined;
  const colors = getColorsFromWallPaper(wallPaper);
  const isPattern = !!(wallPaper as WallPaper.wallPaper)?.pFlags?.pattern;
  const themeName = (resolved.theme as AppTheme)?.name;
  const useOverlayRender = themeName === 'tinted';
  // tinted forces the rendering knobs (overlay + intensity 38) of the default tinted wallpaper, whatever the picked theme's intensity sign
  let intensity = wallPaper.settings?.intensity && wallPaper.settings.intensity / 100;
  if(useOverlayRender && isPattern) intensity = -0.38;
  const isDarkPattern = useOverlayRender || (!!intensity && intensity < 0);

  let patternCanvas: HTMLCanvasElement | undefined;
  let gradientCanvas: HTMLCanvasElement | undefined;
  let image: HTMLImageElement | undefined;
  let patternRenderer: ChatBackgroundPatternRenderer | undefined;
  let gradientRenderer: ChatBackgroundGradientRenderer | undefined;
  let giftModel: GiftModel | undefined;

  if(url && isPattern) {
    patternRenderer = ChatBackgroundPatternRenderer.getInstance({
      element: layer,
      url,
      width,
      height,
      mask: isDarkPattern && !useOverlayRender,
      giftSymbol: giftAttributes?.pattern?.document as MyDocument
    });
    patternCanvas = patternRenderer.createCanvas();
    patternCanvas.classList.add(styles.CanvasCommon);
    if(!isDarkPattern || useOverlayRender) patternCanvas.classList.add(styles.Blend);
    if(useOverlayRender) patternCanvas.classList.add(styles.DarkPatternInvert);
    if(giftAttributes?.model) {
      giftModel = createGiftModel(patternRenderer, patternCanvas, giftAttributes.model.document as MyDocument);
    }
  } else if(url) {
    image = document.createElement('img');
    image.alt = '';
    // painted in the frame it goes in: decoded off the frame, the slot's bare backdrop showed for a frame or more
    image.decoding = 'sync';
    image.classList.add(styles.CanvasCommon);
  }

  if(colors) {
    const created = ChatBackgroundGradientRenderer.create(colors);
    gradientRenderer = created.gradientRenderer;
    gradientCanvas = created.canvas;
    gradientCanvas.classList.add(styles.CanvasCommon, styles.GradientCanvas);
  }

  if(image && !themeControllerSingleton.isNightThemeName(themeName || untrack(() => themeControllerSingleton.getResolvedThemeName()))) {
    intensity = 0;
  }

  if(intensity) {
    const setOpacityTo = image ?? (isDarkPattern && !useOverlayRender ? gradientCanvas : patternCanvas);
    let opacityMax = Math.abs(intensity) * (isDarkPattern && !useOverlayRender ? .5 : 1);
    if(image) opacityMax = 1 - intensity;
    else if(isDarkPattern && !useOverlayRender) opacityMax = Math.max(0.3, opacityMax);
    setOpacityTo?.style.setProperty('--opacity-max', '' + opacityMax);
  }

  const readyPromise = new Promise<void>((resolve) => {
    if(patternRenderer && patternCanvas) {
      patternRenderer.renderToCanvas(patternCanvas).catch((err) => {
        log.warn('pattern render failed', err);
      }).then(() => resolve());
    } else if(image && url) {
      renderImageFromUrl(image, url, () => resolve(), false);
    } else {
      resolve();
    }
  });

  return {
    resolved,
    isPattern,
    isDarkPattern,
    isTinted: useOverlayRender,
    patternRenderer,
    patternCanvas,
    gradientRenderer,
    gradientCanvas,
    image,
    giftModel,
    readyPromise
  };
}

function disposeBuilt(built: BuiltContent) {
  if(built.patternRenderer && built.patternCanvas) built.patternRenderer.cleanup(built.patternCanvas);
  if(built.gradientRenderer) built.gradientRenderer.cleanup();
  built.giftModel?.dispose();
}

function attachBuiltToSlot(slot: Slot, built: BuiltContent) {
  slot.el.classList.toggle(styles.IsPattern, built.isPattern);
  slot.el.classList.toggle(styles.IsImage, !!built.image);
  slot.el.classList.toggle(styles.IsTinted, built.isTinted);

  if(built.gradientCanvas) slot.el.append(built.gradientCanvas);
  if(built.patternCanvas) slot.el.append(built.patternCanvas);
  if(built.image) slot.el.append(built.image);
  if(built.giftModel) slot.el.append(built.giftModel.el);

  slot.appliedTheme = built.resolved.theme;
  slot.appliedWallPaper = built.resolved.wallPaper;
  slot.gradientRenderer = built.gradientRenderer;
  slot.patternRenderer = built.patternRenderer;
  slot.gradientCanvas = built.gradientCanvas;
  slot.patternCanvas = built.patternCanvas;
  slot.image = built.image;
  slot.giftModel = built.giftModel;
}

function clearSlot(slot: Slot) {
  if(slot.patternRenderer && slot.patternCanvas) {
    slot.patternRenderer.cleanup(slot.patternCanvas);
  }
  if(slot.gradientRenderer) {
    slot.gradientRenderer.cleanup();
  }
  slot.giftModel?.dispose();
  while(slot.el.firstChild) slot.el.removeChild(slot.el.firstChild);
  slot.appliedTheme = undefined;
  slot.appliedWallPaper = undefined;
  slot.gradientRenderer = undefined;
  slot.patternRenderer = undefined;
  slot.gradientCanvas = undefined;
  slot.patternCanvas = undefined;
  slot.image = undefined;
  slot.colorsOnly = undefined;
  slot.giftModel = undefined;
}

function transitionClassFor(transition: ChatBackgroundTransition): string | undefined {
  switch(transition) {
    case 'crossfade-forwards': return styles.SlotCrossfadeForwards;
    case 'crossfade-backwards': return styles.SlotCrossfadeBackwards;
    default: return undefined;
  }
}

function resolveTransition(
  requested: ChatBackgroundTransition | undefined,
  cached: boolean,
  hadPrevious: boolean
): ChatBackgroundTransition {
  if(!hadPrevious || !requested || requested === 'auto') {
    return cached ? 'instant' : 'fade';
  }
  return requested;
}

// By the picture's URL: its average colour takes decoding the whole of it on the main thread, and it is asked for on every opening.
// Not by a data URL, which is the picture itself.
const imageHighlightingColors: Map<string, string> = new Map();
const MAX_IMAGE_COLORS = 50;

function computeHighlightingHsla({image, gradientRenderer}: BuiltContent, url?: string): string | undefined {
  try {
    if(!image || !url) {
      return gradientRenderer && highlightingColor(Array.from(gradientRenderer.getAverageColor()) as any);
    }

    let color = imageHighlightingColors.get(url);
    if(!color) {
      color = highlightingColor(Array.from(averageColorFromImage(image)) as any);
      if(imageHighlightingColors.size >= MAX_IMAGE_COLORS) imageHighlightingColors.clear();
      if(isObjectURL(url)) imageHighlightingColors.set(url, color);
    }

    return color;
  } catch(err) {
    log.warn('highlighting color failed', err);
  }
}

function createSlotEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.classList.add(styles.Slot);
  return el;
}

export const ChatBackground: Component<ChatBackgroundProps> = (props) => {
  let layer!: HTMLDivElement;

  let visibleSlot!: Slot;
  let stagingSlot!: Slot;
  /** What the staging slot holds for its reveal. */
  let staged: BuiltContent | undefined;

  let tempId = 0;

  const themeController = (): ThemeController => props.themeController ?? themeControllerSingleton;
  const managers = (): ReadingManagers | undefined => props.managers ?? rootScope.managers;

  let settleFade: (() => void) | undefined;
  let releasePattern: VoidFunction | undefined;

  const presentStagingSlot = (transition: ChatBackgroundTransition) => {
    staged = undefined;
    settleFade?.();
    releasePattern?.();
    releasePattern = undefined;
    const incoming = stagingSlot;
    const outgoing = visibleSlot;

    incoming.el.classList.remove(...FADE_TRANSITION_CLASSES);
    outgoing.el.classList.remove(...FADE_TRANSITION_CLASSES);

    if(transition === 'fade' && !liteMode.isAvailable('animations')) {
      transition = 'instant';
    }

    // the replaced background stays whole under a fade: fading both let the page's white through
    // Both animated paths need a layout read before changing SlotActive so the browser has a start state for the transition.
    if(transition === 'fade') {
      layer.append(incoming.el);
      incoming.el.classList.add(styles.SlotFade);
      void incoming.el.offsetWidth;
      incoming.el.classList.add(styles.SlotActive);
      [visibleSlot, stagingSlot] = [incoming, outgoing];

      const settle = settleFade = () => {
        incoming.el.removeEventListener('transitionend', onTransitionEnd);
        if(settleFade === settle) settleFade = undefined;
        outgoing.el.classList.remove(styles.SlotActive);
        clearSlot(outgoing);
      };
      const onTransitionEnd = (e: TransitionEvent) => {
        if(e.target === incoming.el) settle();
      };
      incoming.el.addEventListener('transitionend', onTransitionEnd);
      return;
    }

    const transitionClass = transitionClassFor(transition);
    if(transitionClass) {
      incoming.el.classList.add(transitionClass);
      outgoing.el.classList.add(transitionClass);
    }

    if(transition === 'instant') {
      incoming.el.classList.add(styles.SlotActive);
      outgoing.el.classList.remove(styles.SlotActive);
      [visibleSlot, stagingSlot] = [incoming, outgoing];
      clearSlot(stagingSlot);
      return;
    }

    void incoming.el.offsetWidth;

    incoming.el.classList.add(styles.SlotActive);
    outgoing.el.classList.remove(styles.SlotActive);

    [visibleSlot, stagingSlot] = [incoming, outgoing];

    if(stagingSlot.appliedWallPaper) {
      stagingSlot.el.addEventListener('transitionend', () => {
        stagingSlot.el.classList.remove(styles.SlotActive);
        clearSlot(stagingSlot);
      }, {once: true});
    }
  };

  onMount(() => {
    visibleSlot = {el: createSlotEl()};
    stagingSlot = {el: createSlotEl()};
    layer.append(visibleSlot.el, stagingSlot.el);

    const onResize = () => ChatBackgroundPatternRenderer.resizeInstancesOf(layer);
    window.addEventListener('resize', onResize);
    onCleanup(() => {
      window.removeEventListener('resize', onResize);
      releasePattern?.();
      clearSlot(visibleSlot);
      clearSlot(stagingSlot);
    });
  });

  createEffect(on(
    () => [props.theme, props.wallPaper, props.peerId] as const,
    async(deps) => {
      const [propTheme, propWallPaper, propPeerId] = deps;
      const myTempId = ++tempId;
      const ctl = themeController();
      const mgrs = managers();
      const {onRevealed} = props;

      let theme = propTheme;
      let wallPaper = propWallPaper;
      if(propPeerId && !theme && !wallPaper && mgrs) {
        const fromPeer = await resolveFromPeer(propPeerId, mgrs);
        if(myTempId !== tempId) return;
        theme = fromPeer.theme;
        wallPaper = fromPeer.wallPaper;
      }

      const resolved = resolveBackgroundSync({theme, wallPaper}, ctl);

      if(visibleSlot.appliedTheme === resolved.theme && visibleSlot.appliedWallPaper === resolved.wallPaper && !visibleSlot.colorsOnly) {
        log('same background, skipping');
        staged = undefined;
        props.onCachedStatus?.(true);
        props.deferReveal?.(noop);
        onRevealed?.();
        props.onReady?.();
        return;
      }

      const {urlOrPromise} = getWallPaperUrl(resolved.wallPaper, mgrs);
      let url: string | undefined;
      let cached = true;
      if(urlOrPromise !== undefined) {
        cached = !(urlOrPromise instanceof Promise);
        props.onCachedStatus?.(cached);
        if(
          !cached &&
          props.colorsFirst &&
          (resolved.wallPaper as WallPaper.wallPaper)?.pFlags?.pattern &&
          getColorsFromWallPaper(resolved.wallPaper)
        ) {
          settleFade?.();
          clearSlot(stagingSlot);
          attachBuiltToSlot(stagingSlot, buildContent(layer, resolved, undefined, 0, 0));
          stagingSlot.colorsOnly = true;
          presentStagingSlot('instant');
        }

        try {
          url = await urlOrPromise;
        } catch(err) {
          log.warn('wallpaper load failed', err);
          if(myTempId === tempId) props.onReady?.();
          return;
        }
        if(myTempId !== tempId) return;
      } else {
        props.onCachedStatus?.(true);
      }

      const built = buildContent(
        layer,
        resolved,
        url,
        props.width ?? windowSize.width,
        props.height ?? windowSize.height
      );
      await built.readyPromise;
      if(myTempId !== tempId) {
        disposeBuilt(built);
        return;
      }

      const hadPrevious = !!visibleSlot.appliedWallPaper;
      const transition = visibleSlot.colorsOnly ? 'fade' : resolveTransition(props.transition, cached, hadPrevious);

      settleFade?.();
      clearSlot(stagingSlot);
      attachBuiltToSlot(stagingSlot, built);
      staged = built;

      const hsla = computeHighlightingHsla(built, url);

      // `gradientRendererRef` and `onHighlightColor` ride inside `reveal`: they change in the same paint frame as the slot flip, and not at all for a chat left before it
      const reveal = () => {
        if(staged !== built) return;
        presentStagingSlot(transition);
        // In PiP the pattern can be cover-fitted to a different aspect ratio than the gradient.
        if(IS_CHROMIUM && layer.ownerDocument === document && layer.parentElement === appChatBackground.element &&
          built.gradientCanvas && built.gradientRenderer && built.patternRenderer &&
          built.patternCanvas?.classList.contains(styles.Blend) && !built.giftModel) {
          releasePattern = cachePattern(built.gradientCanvas, built.patternCanvas, built.gradientRenderer, built.patternRenderer);
        }
        props.gradientRendererRef?.(built.gradientRenderer, {
          isDarkMaskPattern: built.isDarkPattern && !built.isTinted
        });
        if(hsla) props.onHighlightColor?.(hsla);
        onRevealed?.();
      };
      if(props.deferReveal) {
        props.deferReveal(reveal);
      } else {
        reveal();
      }
      props.onReady?.();
    }
  ));

  return <div ref={layer} class={classNames(styles.Layer, props.class)} />;
};

const appChatBackground = (() => {
  const element = document.createElement('div');
  element.setAttribute('aria-hidden', 'true');

  const [props, setProps] = createSignal<ChatBackgroundProps>({});

  let activeGradientRenderer: ChatBackgroundGradientRenderer | undefined;
  let activeGradientMeta: ActiveBackgroundMeta | undefined;
  const gradientRendererListeners = new Set<(r: ChatBackgroundGradientRenderer | undefined, meta?: ActiveBackgroundMeta) => void>();
  let mounted = false;

  let pendingResolve: (() => void) | undefined;
  let latestReady: Promise<void> = Promise.resolve();
  let pendingTheme: ChatBackgroundTheme | undefined;
  let pendingWallPaper: WallPaper | undefined;
  // the signal is not read here: callers run in a reactive scope, so it would subscribe, then setProps, then recurse
  let lastAppliedTheme: ChatBackgroundTheme | undefined;
  let lastAppliedWallPaper: WallPaper | undefined;
  let lastHighlightHsla: string | undefined;
  let hasSettled = false;
  // `ownedTheme` / `ownedWallPaper` hold the raw opts of a per-chat background: the `theme_changed` re-paint re-publishes them here, in sync with the view-transition reveal, not via the chat's async re-publish
  let backgroundOwnedByChat = false;
  let ownedTheme: ChatBackgroundTheme | undefined;
  let ownedWallPaper: WallPaper | undefined;
  let ownedWallPaperResolver: (() => WallPaper) | undefined;
  const getRepublishedWallPaper = () => backgroundOwnedByChat ? {
    wallPaper: ownedWallPaperResolver ? ownedWallPaperResolver() : ownedWallPaper,
    resolveWallPaper: ownedWallPaperResolver
  } : {};

  const attach = (parent: HTMLElement = document.body) => {
    if(element.parentElement !== parent) {
      parent.insertBefore(element, parent.firstChild);
    }
    if(mounted) return;
    mounted = true;

    const onGradientRenderer: ChatBackgroundProps['gradientRendererRef'] = hotRef((r, meta) => {
      activeGradientRenderer = r;
      activeGradientMeta = meta;
      for(const listener of gradientRendererListeners) listener(r, meta);
    });

    render(() => (
      <ChatBackground
        theme={props().theme}
        wallPaper={props().wallPaper}
        transition={props().transition}
        gradientRendererRef={onGradientRenderer}
        onHighlightColor={(hsla) => {
          lastHighlightHsla = hsla;
          // :root is always updated (the auth shell, sidebars and bubbles outside a chat container read it); the singleton is no ancestor of bubbles
          themeControllerSingleton.applyHighlightingColor({hsla});
          // a chat passes its container as the target so its bubbles see its own hsla
          props().onHighlightColor?.(hsla);
        }}
        onCachedStatus={(cached) => props().onCachedStatus?.(cached)}
        onReady={() => props().onReady?.()}
        onRevealed={props().onRevealed}
        deferReveal={props().deferReveal}
      />
    ), element);
  };

  const setBackground = (opts: {
    theme?: ChatBackgroundTheme,
    wallPaper?: WallPaper,
    transition?: ChatBackgroundTransition,
    onCachedStatus?: (cached: boolean) => void,
    onHighlightColor?: (hsla: string) => void,
    deferReveal?: (reveal: () => void) => void,
    /** Theme switches must resolve the chat's own wallpaper again instead of restoring the theme default. */
    resolveWallPaper?: () => WallPaper
  } = {}): Promise<void> => {
    // resolved up front: the Chat Wallpaper tab mutates the global wallpaper and calls with no opts, which would match the previous `undefined` and skip the re-render
    const {theme: resolvedTheme, wallPaper: resolvedWallPaper} =
      resolveBackgroundSync({theme: opts.theme, wallPaper: opts.wallPaper}, themeControllerSingleton);

    // per-chat ownership: an explicit theme differing from the global one, or an explicit wallpaper; updated on every call so a plain `setBackground` clears it
    backgroundOwnedByChat = (!!opts.theme && opts.theme !== untrack(() => themeControllerSingleton.getTheme())) || !!opts.wallPaper;
    ownedTheme = opts.theme;
    ownedWallPaper = opts.wallPaper;
    ownedWallPaperResolver = opts.wallPaper ? opts.resolveWallPaper : undefined;

    // a render for the same resolved background is in flight (the theme switch re-publishes twice): attach to it, as superseding would resolve `getReadyPromise()` early and snapshot a half-done state. Not for `deferReveal` callers (peer changes), which own the reveal
    if(pendingResolve && !opts.deferReveal && pendingTheme === resolvedTheme && pendingWallPaper === resolvedWallPaper) {
      opts.onCachedStatus?.(true);
      if(lastHighlightHsla !== undefined) opts.onHighlightColor?.(lastHighlightHsla);
      return latestReady;
    }

    pendingResolve?.();

    let resolve!: () => void;
    latestReady = new Promise<void>((r) => resolve = r);
    pendingResolve = resolve;

    // already on screen: nothing to wait for
    if(hasSettled && lastAppliedTheme === resolvedTheme && lastAppliedWallPaper === resolvedWallPaper) {
      // the inner effect drops a render that is not on screen yet: it belongs to a chat already left
      setProps({theme: resolvedTheme, wallPaper: resolvedWallPaper});

      opts.onCachedStatus?.(true);
      // A returning chat still needs the wallpaper's highlight color on its container even when the background is already current.
      if(lastHighlightHsla !== undefined) {
        opts.onHighlightColor?.(lastHighlightHsla);
      }
      opts.deferReveal?.(noop);
      resolve();
      if(pendingResolve === resolve) pendingResolve = undefined;
      return latestReady;
    }

    pendingTheme = resolvedTheme;
    pendingWallPaper = resolvedWallPaper;
    setProps({
      theme: resolvedTheme,
      wallPaper: resolvedWallPaper,
      transition: opts.transition,
      onCachedStatus: opts.onCachedStatus,
      onHighlightColor: opts.onHighlightColor,
      deferReveal: opts.deferReveal,
      onRevealed: () => {
        lastAppliedTheme = resolvedTheme;
        lastAppliedWallPaper = resolvedWallPaper;
      },
      onReady: () => {
        hasSettled = true;
        if(pendingTheme === resolvedTheme && pendingWallPaper === resolvedWallPaper) {
          pendingTheme = undefined;
          pendingWallPaper = undefined;
        }
        resolve();
        if(pendingResolve === resolve) pendingResolve = undefined;
      }
    });

    return latestReady;
  };

  // `instant`, not `fade`: themeController's view transition awaits this re-render and snapshots it, so the wallpaper must be fully on screen; the resolved theme is a fresh reference so the inner effect re-fires
  rootScope.addEventListener('theme_changed', () => {
    if(!hasSettled) return;
    setBackground({
      theme: backgroundOwnedByChat ? ownedTheme : themeControllerSingleton.getTheme(),
      ...getRepublishedWallPaper(),
      transition: 'instant'
    });
  });

  return {
    element,
    attach,
    setBackground,
    getActiveGradientRenderer: () => activeGradientRenderer,
    onActiveGradientRendererChange: (
      listener: (r: ChatBackgroundGradientRenderer | undefined, meta?: ActiveBackgroundMeta) => void
    ) => {
      gradientRendererListeners.add(listener);
      listener(activeGradientRenderer, activeGradientMeta);
      return () => {
        gradientRendererListeners.delete(listener);
      };
    },
    getReadyPromise: () => latestReady,
    resize: () => ChatBackgroundPatternRenderer.resizeInstancesOf(element),
    /** The canvas / gradient renderer does not survive a Document PiP move: cloning the theme gives a new reference so both reference guards re-fire. */
    reRender: () => setBackground({
      theme: backgroundOwnedByChat ? (ownedTheme && {...ownedTheme}) : {...themeControllerSingleton.getTheme()},
      ...getRepublishedWallPaper(),
      transition: 'instant'
    })
  };
})();

export type AppChatBackground = typeof appChatBackground;
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appChatBackground = appChatBackground);
export default appChatBackground;
