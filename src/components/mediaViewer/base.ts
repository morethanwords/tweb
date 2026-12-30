// * zoom part from WebZ
// * https://github.com/Ajaxy/telegram-tt/blob/069f4f5b2f2c7c22529ccced876842e7f9cb81f4/src/components/mediaViewer/MediaViewerSlides.tsx

import applyWithoutTransition from '@helpers/dom/applyWithoutTransition';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import deferredPromise from '@helpers/cancellablePromise';
import mediaSizes from '@helpers/mediaSizes';
import calcImageInBox from '@helpers/calcImageInBox';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {IS_APPLE_MOBILE, IS_MOBILE, IS_MOBILE_SAFARI, IS_SAFARI} from '@environment/userAgent';
import {logger} from '@lib/logger';
import VideoPlayer from '@lib/mediaPlayer';
import type {SubtitleSource} from '@lib/mediaPlayer/subtitleAudio';
import rootScope from '@lib/rootScope';
import animationIntersector from '@components/animationIntersector';
import appMediaPlaybackController, {AppMediaPlaybackController} from '@components/appMediaPlaybackController';
import ButtonIcon from '@components/buttonIcon';
import {ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle, {createButtonMenuVisibility} from '@components/buttonMenuToggle';
import ProgressivePreloader from '@components/preloader';
import SwipeHandler, {ZoomDetails} from '@components/swipeHandler';
import {formatFullSentTime} from '@helpers/date';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {InputGroupCall, Message, MessageMedia, PhotoSize} from '@layer';
import findUpClassName from '@helpers/dom/findUpClassName';
import renderImageFromUrl, {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import isModKeyPressed from '@helpers/dom/isModKeyPressed';
import {FOCUS_TRAP_ATTACHED_ATTRIBUTE} from '@helpers/dom/focusTrap';
import Modes from '@config/modes';
import cancelEvent from '@helpers/dom/cancelEvent';
import replaceContent from '@helpers/dom/replaceContent';
import {doubleRaf, fastRaf} from '@helpers/schedulers';
import RangeSelector from '@components/rangeSelector';
import windowSize from '@helpers/windowSize';
import ListLoader from '@helpers/listLoader';
import EventListenerBase from '@helpers/eventListenerBase';
import {MyMessage} from '@appManagers/appMessagesManager';
import {NULL_PEER_ID} from '@appManagers/constants';
import {getMessageWithRichMedia} from '@appManagers/utils/richMessage/getRichMessageMedia';
import {isFullScreen} from '@helpers/dom/fullScreen';
import {attachClickEvent, hasMouseMovedSinceDown, isTouchPress} from '@helpers/dom/clickEvent';
import SearchListLoader from '@helpers/searchListLoader';
import createVideo from '@helpers/dom/createVideo';
import {AppManagers} from '@lib/managers';
import getMediaThumbIfNeeded from '@helpers/getStrippedThumbIfNeeded';
import {THUMB_TYPE_FULL} from '@appManagers/constants';
import setAttachmentSize, {MIN_SIDE_SIZE} from '@helpers/setAttachmentSize';
import wrapEmojiText from '@richTextProcessor/wrapEmojiText';
import LazyLoadQueueBase from '@components/lazyLoadQueueBase';
import overlayCounter from '@helpers/overlayCounter';
import contextMenuController from '@helpers/contextMenuController';
import appDownloadManager from '@lib/appDownloadManager';
import noop from '@helpers/noop';
import {concealVideo} from '@components/wrappers/mediaSpoiler';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {toastNew} from '@components/toast';
import clamp from '@helpers/number/clamp';
import debounce from '@helpers/schedulers/debounce';
import isBetween from '@helpers/number/isBetween';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import liteMode from '@helpers/liteMode';
import {avatarNew, findUpAvatar} from '@components/avatarNew';
import {Middleware, MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import onMediaLoad, {shouldIgnoreVideoError} from '@helpers/onMediaLoad';
import isMediaNetworkError from '@helpers/isMediaNetworkError';
import handleVideoLeak from '@helpers/dom/handleVideoLeak';
import Icon from '@components/icon';
import {replaceButtonIcon} from '@components/button';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import {MediaSize} from '@helpers/mediaSize';
import {getRtmpStreamUrl} from '@lib/rtmp/url';
import boxBlurCanvasRGB from '@vendor/fastBlur';
import {_i18n, i18n} from '@lib/langPack';
import {getIconButtonLabelKey} from '@helpers/dom/iconButtonLabel';
import {setDirection} from '@helpers/dom/setInnerHTML';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import getInlineArrowKeys from '@helpers/dom/getInlineArrowKeys';
import getQualityLevels, {playsOverHls} from '@lib/hls/getQualityLevels';
import {snapQualityHeight} from '@lib/hls/snapQualityHeight';
import {ButtonMenuItemWithAuxiliaryText} from '@lib/mediaPlayer/qualityLevelsSwitchButton';
import formatBytes from '@helpers/formatBytes';
import {centerX, centerY} from '@helpers/dom/boxGeometry';
import {applyMediaFlightStyle, getMediaFlightOrigin, HAS_REGISTERED_MEDIA_FLIGHT, MEDIA_FLIGHT_PROGRESS_PROPERTY, MediaFlightTarget} from '@components/mediaViewer/mediaFlight';
import snapshotRenderedMedia, {cloneRenderedMediaSnapshot, copyUsableRenderedImage} from '@components/mediaViewer/snapshotRenderedMedia';
import createViewerFocusTrap from '@components/mediaViewer/viewerFocusTrap';
import getMediaViewerDocumentSize from '@components/mediaViewer/documentSize';
import getShownVideo from '@components/mediaViewer/shownVideo';
import createSlideMenu from '@components/mediaViewer/slideMenu';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import isSilentVideo from '@appManagers/utils/docs/isSilentVideo';
import type {ChatFeedSink} from '@components/chat/feedActions';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import assumeType from '@helpers/assumeType';
import {createRoot, createResource, createEffect, createMemo} from 'solid-js';
import readBlobAsText from '@helpers/blob/readBlobAsText';
import {pinObjectURL} from '@helpers/objectUrl';
import {Storyboard, StoryboardFrame} from '@lib/mediaPlayer/preview';
import apiManagerProxy from '@lib/apiManagerProxy';
import cloneDOMRect from '@helpers/dom/cloneDOMRect';
import isVideoStalled from '@helpers/dom/isVideoStalled';
import createSourceFloatings from '@components/mediaViewer/sourceFloatings';
import {bindManagersToSession, getSessionOf} from '@lib/accounts/bindManagersToAccount';
import {isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotHost, hotHostsBy} from '@helpers/hotModule';

const ZOOM_STEP = 0.5;
const ZOOM_INITIAL_VALUE = 1;
const ZOOM_MIN_VALUE = 0.5;
const ZOOM_MAX_VALUE = 4;
// Like the slideshow, ignore motion older than 100 ms. A stationary finger sends no touchmove.
const PAN_VELOCITY_WINDOW = 100;

const OPEN_TRANSITION_TIME = 200;
const MOVE_TRANSITION_TIME = 350;

const RESERVE_TOP_DESKTOP = 80;
const RESERVE_BOTTOM_DESKTOP = 110;
const RESERVE_TOP_MOBILE = 0;
const RESERVE_BOTTOM_MOBILE = 0;

const VIDEO_MIN_WIDTH = 420;

export const MEDIA_VIEWER_CLASSNAME = 'media-viewer';

type Transform = {
  x: number;
  y: number;
  scale: number;
};

export type VideoTimestamp = {
  time: number;
  text?: string;
};

function prepareStoryboard({
  message,
  middleware
}: {
  message?: Message.message,
  middleware: Middleware
}) {
  if(!message?.media) {
    return;
  }

  const altDocuments = (message.media as MessageMedia.messageMediaDocument).alt_documents as MyDocument[] || [];
  const mapDoc = altDocuments.find((d) => d.mime_type === 'application/x-tgstoryboardmap');
  if(!mapDoc) {
    return;
  }

  const docId = mapDoc.file_name?.split(':')[1];
  const doc = docId ? altDocuments.find((d) => d.id === docId) : undefined;

  if(!doc) {
    return;
  }

  return createRoot((dispose) => {
    middleware.onClean(dispose);
    const [imageFileURL] = createResource(doc, () => {
      return appDownloadManager.downloadMediaURL({media: doc});
    });

    const [image] = createResource(imageFileURL, async(url) => {
      if(!url) {
        return;
      }

      const image = new Image();
      await renderImageFromUrlPromise(image, url, false);
      return image;
    });

    const [mapFile] = createResource(mapDoc, () => {
      return appDownloadManager.downloadMedia({media: mapDoc});
    });

    const [map] = createResource(mapFile, async(file) => {
      if(!file) {
        return;
      }

      const text = await readBlobAsText(file);
      const lines = text.split('\n');
      const fileNameLine = lines.shift();
      const frameWidth = Number(lines.shift()?.split('=').pop());
      const frameHeight = Number(lines.shift()?.split('=').pop());
      if(!lines[lines.length - 1].trim()) {
        lines.pop();
      }
      const frames: StoryboardFrame[] = lines.map((line) => {
        const [time, left, top] = line.split(',').map(Number);
        return {time, left, top};
      });
      return {frameWidth, frameHeight, frames};
    });

    const storyboard = createMemo<Storyboard | undefined>(() => {
      const image$ = image();
      const map$ = map();
      return image$ && map$ ? {
        image: image$,
        ...map$
      } : undefined;
    });

    return storyboard;
  });
}

export default class AppMediaViewerBase<
  ContentAdditionType extends string,
  ButtonsAdditionType extends string,
  TargetType extends {element?: HTMLElement | null}
> extends EventListenerBase<{
  setMoverBefore: () => void,
  setMoverAfter: () => void
}> {
  protected wholeDiv: HTMLElement;
  protected overlaysDiv: HTMLElement;
  protected author: {
    avatarEl: ReturnType<typeof avatarNew>,
    avatarMiddlewareHelper?: MiddlewareHelper,
    container: HTMLElement,
    nameEl: HTMLElement,
    date: HTMLElement
  } = {} as any;
  protected content: {[k in 'main' | 'container' | 'media' | 'mover' | ContentAdditionType]: HTMLElement} = {} as any;
  protected buttons: {[k in 'download' | 'close' | 'prev' | 'next' | 'mobile-close' | 'zoomin' | 'rotate' | ButtonsAdditionType]: HTMLElement} = {} as any;
  protected topbar: HTMLElement;
  protected moversContainer: HTMLElement;

  protected tempId = 0;
  protected preloader: ProgressivePreloader;
  protected preloaderStreamable: ProgressivePreloader;

  protected log: ReturnType<typeof logger>;

  protected isFirstOpen = true;

  protected setMoverPromise: Promise<void> | null;
  protected setMoverAnimationPromise: Promise<void> | null;
  private moverTransitionCancels = new WeakMap<HTMLElement, () => void>();

  protected lazyLoadQueue: LazyLoadQueueBase;

  protected highlightSwitchersTimeout: number;

  protected streamEnded: boolean = false;

  protected downloadQualityMenuOptions: ButtonMenuItemOptionsVerifiable[] = [];
  protected get hasQualityOptions() {
    return this.downloadQualityMenuOptions.length > 0;
  }

  protected onDownloadClick: (e: MouseEvent | TouchEvent, docId?: DocId) => void;
  protected onPrevClick: (target: TargetType) => void;
  protected onNextClick: (target: TargetType) => void;

  protected disposeSolid?: () => void;

  protected videoPlayer: VideoPlayer | undefined;
  /** Hides the desktop ⋮ while none of its actions is offered: call once what their `verify` reads has changed */
  protected updateMoreMenu: () => void = noop;
  private slideMenu = createSlideMenu(() => ({id: this.tempId, target: this.target}));
  protected adminPanel: HTMLDivElement;

  protected zoomElements: {
    container: HTMLElement,
    btnOut: HTMLElement,
    btnIn: HTMLElement,
    rangeSelector: RangeSelector
  } = {} as any;
  protected transform: Transform = {x: 0, y: 0, scale: ZOOM_INITIAL_VALUE};
  // Accumulated rotation in degrees (multiples of 90, counterclockwise = negative).
  protected rotation: number = 0;
  protected isZooming: boolean;
  protected isGesturingNow: boolean;
  protected isZoomingNow: boolean;
  protected draggingType: 'wheel' | 'touchmove' | 'mousemove' | undefined;
  protected initialContentRect: DOMRect | undefined;
  protected mediaRefitSize?: MediaSize;
  protected live: boolean;

  protected ctrlKeyDown: boolean;
  protected releaseSingleMedia: ReturnType<AppMediaPlaybackController['setSingleMedia']> | undefined;
  protected navigationItem: NavigationItem;

  protected managers: AppManagers;
  protected swipeHandler: SwipeHandler;
  protected closing: boolean;
  protected returnFocusTo: HTMLElement | undefined;
  protected focusTrap: ReturnType<typeof createViewerFocusTrap>;

  protected lastTransform: Transform = this.transform;
  protected lastZoomCenter: {x: number, y: number} = this.transform;
  protected lastDragOffset: {x: number, y: number} = this.transform;
  private panVelocity: {x: number, y: number} | undefined;
  private lastPanTime: number | undefined;
  protected clampZoomDebounced: ReturnType<typeof debounce<() => void>>;
  protected ignoreNextClick: boolean | undefined;

  protected middlewareHelper: MiddlewareHelper;

  private overlayDepth = 0;

  protected videoTimestamps: VideoTimestamp[] = [];

  get target() {
    return this.listLoader.current;
  }

  set target(value) {
    this.listLoader.current = value;
  }

  constructor(
    protected listLoader: ListLoader<TargetType, any>,
    topButtons: Array<keyof AppMediaViewerBase<ContentAdditionType, ButtonsAdditionType, TargetType>['buttons']>,
    protected extraHeightPadding = 0
  ) {
    super(false);

    this.managers = bindManagersToSession(rootScope.managers);
    this.middlewareHelper = getMiddleware();

    this.log = logger('AMV');
    this.preloader = new ProgressivePreloader();
    this.preloaderStreamable = new ProgressivePreloader({
      cancelable: false,
      streamable: true
    });
    this.preloader.construct();
    this.preloaderStreamable.construct();
    this.lazyLoadQueue = new LazyLoadQueueBase();

    this.wholeDiv = document.createElement('div');
    this.wholeDiv.classList.add(MEDIA_VIEWER_CLASSNAME + '-whole');
    this.wholeDiv.setAttribute('role', 'dialog');
    this.wholeDiv.setAttribute('aria-modal', 'true');
    _i18n(this.wholeDiv, 'KeyboardShortcuts.Section.MediaViewer', undefined, 'aria-label');

    this.overlaysDiv = document.createElement('div');
    this.overlaysDiv.classList.add('overlays');

    const mainDiv = document.createElement('div');
    mainDiv.classList.add(MEDIA_VIEWER_CLASSNAME);

    const topbar = this.topbar = document.createElement('div');
    topbar.classList.add(MEDIA_VIEWER_CLASSNAME + '-topbar', MEDIA_VIEWER_CLASSNAME + '-appear');

    const topbarLeft = document.createElement('div');
    topbarLeft.classList.add(MEDIA_VIEWER_CLASSNAME + '-topbar-left');

    this.buttons['mobile-close'] = ButtonIcon('close', {onlyMobile: true});

    this.author.container = document.createElement('div');
    this.author.container.classList.add(MEDIA_VIEWER_CLASSNAME + '-author', 'no-select');
    const authorRight = document.createElement('div');
    authorRight.classList.add(MEDIA_VIEWER_CLASSNAME + '-author-right');

    this.author.nameEl = document.createElement('div');
    this.author.nameEl.classList.add(MEDIA_VIEWER_CLASSNAME + '-name');

    this.author.date = document.createElement('div');
    this.author.date.classList.add(MEDIA_VIEWER_CLASSNAME + '-date');

    authorRight.append(this.author.nameEl, this.author.date);

    this.author.container.append(authorRight);

    const buttonsDiv = document.createElement('div');
    buttonsDiv.classList.add(MEDIA_VIEWER_CLASSNAME + '-buttons');

    topButtons.concat(['download', 'rotate', 'zoomin', 'close']).forEach((name) => {
      // the rotate button turns counterclockwise (as Telegram Desktop), so it wears the left glyph while keeping the plain `rotate` key
      const icon: Icon = name === 'rotate' ? 'rotate_left' : name as Icon;
      const button = ButtonIcon(icon, {noRipple: true, ariaLabel: name === 'rotate' ? 'MediaEditor.RotateLeft' : undefined});
      this.buttons[name] = button;
      buttonsDiv.append(button);
    });

    this.zoomElements.container = document.createElement('div');
    this.zoomElements.container.classList.add('zoom-container');

    this.zoomElements.btnOut = ButtonIcon('zoomout', {noRipple: true});
    attachClickEvent(this.zoomElements.btnOut, () => this.addZoomStep(false));
    this.zoomElements.btnIn = ButtonIcon('zoomin', {noRipple: true});
    attachClickEvent(this.zoomElements.btnIn, () => this.addZoomStep(true));

    this.zoomElements.rangeSelector = new RangeSelector({
      step: 0.01,
      min: ZOOM_MIN_VALUE,
      max: ZOOM_MAX_VALUE,
      withTransition: true,
      ariaLabel: 'AccDescr.Zoom'
    }, ZOOM_INITIAL_VALUE);
    this.zoomElements.rangeSelector.setListeners();
    this.zoomElements.rangeSelector.setHandlers({
      onScrub: (value) => {
        const add = value - this.transform.scale;
        this.addZoom(add);
        this.clampZoomDebounced?.clearTimeout();
      },
      onMouseDown: () => {
        this.onSwipeFirst();
      },
      onMouseUp: () => {
        this.onSwipeReset();
      }
    });

    this.zoomElements.container.append(this.zoomElements.btnOut, this.zoomElements.rangeSelector.container, this.zoomElements.btnIn);
    if(Modes.a11y) this.zoomElements.container.inert = true;

    if(!IS_MOBILE && !IS_APPLE_MOBILE) {
      this.wholeDiv.append(this.zoomElements.container);
    }

    this.content.main = document.createElement('div');
    this.content.main.classList.add(MEDIA_VIEWER_CLASSNAME + '-content');

    this.content.container = document.createElement('div');
    this.content.container.classList.add(MEDIA_VIEWER_CLASSNAME + '-container');

    this.content.media = document.createElement('div');
    this.content.media.classList.add(MEDIA_VIEWER_CLASSNAME + '-media');

    this.content.container.append(this.content.media);

    this.content.main.append(this.content.container);
    mainDiv.append(this.content.main);
    this.overlaysDiv.append(mainDiv);

    topbarLeft.append(this.buttons['mobile-close'], this.author.container);
    topbar.append(topbarLeft, buttonsDiv);

    this.buttons.prev = document.createElement('div');
    this.buttons.prev.className = `${MEDIA_VIEWER_CLASSNAME}-switcher ${MEDIA_VIEWER_CLASSNAME}-switcher-prev`;
    this.buttons.prev.append(Icon('previous', `${MEDIA_VIEWER_CLASSNAME}-sibling-button`, `${MEDIA_VIEWER_CLASSNAME}-prev-button`));

    this.buttons.next = document.createElement('div');
    this.buttons.next.className = `${MEDIA_VIEWER_CLASSNAME}-switcher ${MEDIA_VIEWER_CLASSNAME}-switcher-next`;
    this.buttons.next.append(Icon('next', `${MEDIA_VIEWER_CLASSNAME}-sibling-button`, `${MEDIA_VIEWER_CLASSNAME}-next-button`));

    this.moversContainer = document.createElement('div');
    this.moversContainer.classList.add(MEDIA_VIEWER_CLASSNAME + '-movers');

    this.moversContainer.append(this.buttons.prev, this.buttons.next);

    this.wholeDiv.append(this.overlaysDiv, /* this.buttons.prev, this.buttons.next, */ this.topbar, this.moversContainer);

    this.listLoader.onLoadedMore = () => {
      this.buttons.prev.classList.toggle('hide', !this.listLoader.previous.length);
      this.buttons.next.classList.toggle('hide', !this.listLoader.next.length);
    };

    this.setNewMover();

    if(import.meta.hot) reopenOnHotUpdate(this);
  }

  /** What to call the constructor with for another viewer of the same */
  protected hotArguments?: () => unknown[];

  protected setListeners() {
    attachClickEvent(this.buttons.download, (e) => {
      if(this.hasQualityOptions) return;
      this.onDownloadClick(e);
    });
    this.buttons.download.classList.add('quality-download-options-button-menu');
    ButtonMenuToggle({
      container: this.buttons.download,
      buttons: this.downloadQualityMenuOptions,
      direction: 'bottom-left'
    });

    [this.buttons.close, this.buttons['mobile-close'], this.preloaderStreamable.preloader].forEach((el) => {
      attachClickEvent(el, this.close.bind(this));
    });

    ([[-1, this.buttons.prev], [1, this.buttons.next]] as [number, HTMLElement][]).forEach(([moveLength, button]) => {
      button.addEventListener('click', (e) => {
        cancelEvent(e);
        if(this.setMoverPromise || this.isOpeningFlight()) return;

        this.listLoader.go(moveLength);
      });
    });

    attachClickEvent(this.buttons.zoomin, () => {
      if(this.isZooming) this.resetZoom();
      else {
        this.addZoomStep(true);
      }
    });

    attachClickEvent(this.buttons.rotate, () => this.rotateMedia());

    // ! cannot use the function because it'll cancel slide event on touch devices
    this.wholeDiv.addEventListener('click', this.onClick);

    this.listLoader.onJump = (item, older) => {
      if(older) this.onNextClick(item);
      else this.onPrevClick(item);
    };

    const adjustPosition = (xDiff: number, yDiff: number) => {
      const [x, y] = [xDiff - this.lastDragOffset.x, yDiff - this.lastDragOffset.y];
      const [transform, inBoundsX, inBoundsY] = this.calculateOffsetBoundaries({
        x: this.transform.x + x,
        y: this.transform.y + y,
        scale: this.transform.scale
      });

      if(this.draggingType === 'touchmove') {
        const now = performance.now();
        const elapsed = now - (this.lastPanTime ?? now);
        this.panVelocity = elapsed > 0 && elapsed <= PAN_VELOCITY_WINDOW ? {x: x / elapsed, y: y / elapsed} : undefined;
        this.lastPanTime = now;
      }

      this.lastDragOffset = {
        x: xDiff,
        y: yDiff
      };

      this.setTransform(transform);

      return {inBoundsX, inBoundsY};
    };

    this.clampZoomDebounced = debounce(() => {
      this.onSwipeReset();
    }, 300, false, true);

    this.swipeHandler = new SwipeHandler({
      element: this.wholeDiv,
      onReset: this.onSwipeReset,
      onFirstSwipe: this.onSwipeFirst as any,
      onSwipe: (xDiff, yDiff, e, cancelDrag) => {
        if(isFullScreen()) {
          return;
        }

        if(this.isZooming && !this.isZoomingNow) {
          this.draggingType = e.type as any;
          const {inBoundsX, inBoundsY} = adjustPosition(xDiff, yDiff);
          cancelDrag?.(!inBoundsX, !inBoundsY);

          return;
        }

        if(this.isZoomingNow || !('touches' in e)) {
          return;
        }

        const percents = Math.abs(xDiff) / windowSize.width;
        if(percents > .2 || Math.abs(xDiff) > 125) {
          if((xDiff > 0) !== isDocumentRTL()) {
            this.buttons.prev.click();
          } else {
            this.buttons.next.click();
          }

          return true;
        }

        const percentsY = Math.abs(yDiff) / windowSize.height;
        if(percentsY > .2 || Math.abs(yDiff) > 125) {
          this.close();
          return true;
        }

        return false;
      },
      onZoom: this.onZoom,
      onDoubleClick: ({centerX, centerY}) => {
        if(this.isZooming) {
          this.resetZoom();
        } else {
          const scale = ZOOM_INITIAL_VALUE + 2;
          this.changeZoomByPosition(centerX, centerY, scale);
        }
      },
      verifyTouchTarget: (e) => {
        // * Fix for seek input
        if(isFullScreen() ||
          findUpAsChild(e.target as HTMLElement, this.zoomElements.container) ||
          findUpClassName(e.target, 'ckin__controls') ||
          findUpClassName(e.target, 'media-viewer-caption') ||
          findUpClassName(e.target, 'media-viewer-album-thumbs') ||
          (findUpClassName(e.target, 'media-viewer-topbar') && e.type !== 'wheel')) {
          return false;
        }

        return true;
      },
      cursor: ''
    });
  }

  protected onSwipeFirst = (e?: MouseEvent | TouchEvent | WheelEvent) => {
    this.lastDragOffset = {x: 0, y: 0};
    this.lastPanTime = this.panVelocity = undefined;
    this.lastTransform = {...this.transform};
    if(e?.type !== 'wheel' || !this.ctrlKeyDown) { // keep transition for real mouse wheel
      this.moversContainer.classList.add('no-transition');
      this.zoomElements.rangeSelector.container.classList.remove('with-transition');
    }
    this.isGesturingNow = true;
    this.clampZoomDebounced.clearTimeout();

    if(!this.lastTransform.x && !this.lastTransform.y && !this.isZooming) {
      this.initialContentRect = this.content.media.getBoundingClientRect();
    }
  };

  protected onSwipeReset = (e?: Event) => {
    this.moversContainer.classList.remove('no-transition');
    this.zoomElements.rangeSelector.container.classList.add('with-transition');
    this.clampZoomDebounced.clearTimeout();

    if(e?.type === 'mouseup' && this.draggingType === 'mousemove') {
      this.ignoreNextClick = true;
    }

    this.isZoomingNow = false;
    this.isGesturingNow = false;
    this.draggingType = undefined;

    if(this.closing) {
      return;
    }

    if(this.transform.scale > ZOOM_INITIAL_VALUE) {
      const s1 = Math.min(this.transform.scale, ZOOM_MAX_VALUE);
      const scaleFactor = s1 / this.transform.scale;

      let x1 = this.transform.x * scaleFactor + (this.lastZoomCenter.x - scaleFactor * this.lastZoomCenter.x);
      let y1 = this.transform.y * scaleFactor + (this.lastZoomCenter.y - scaleFactor * this.lastZoomCenter.y);

      if(e?.type === 'touchend' && this.panVelocity && this.lastPanTime !== undefined &&
        performance.now() - this.lastPanTime <= PAN_VELOCITY_WINDOW && liteMode.isAvailable('motion')) {
        // Decelerate to rest over the mover's transform transition.
        x1 += this.panVelocity.x * OPEN_TRANSITION_TIME / 2;
        y1 += this.panVelocity.y * OPEN_TRANSITION_TIME / 2;
      }

      const [transform] = this.calculateOffsetBoundaries({x: x1, y: y1, scale: s1});
      this.lastTransform = transform;
      this.setTransform(transform);
    } else if(this.transform.scale < ZOOM_INITIAL_VALUE) {
      this.resetZoom();
    }
  };

  protected onZoom = ({
    initialCenterX,
    initialCenterY,
    zoom,
    zoomAdd,
    currentCenterX,
    currentCenterY,
    dragOffsetX,
    dragOffsetY,
    zoomFactor
  }: ZoomDetails) => {
    initialCenterX ||= windowSize.width / 2;
    initialCenterY ||= windowSize.height / 2;
    currentCenterX ||= windowSize.width / 2;
    currentCenterY ||= windowSize.height / 2;

    this.isZoomingNow = true;

    const zoomMaxBounceValue = ZOOM_MAX_VALUE * 3;
    const scale = zoomAdd !== undefined ? clamp(this.lastTransform.scale + zoomAdd, ZOOM_MIN_VALUE, zoomMaxBounceValue) : (zoom ?? clamp(this.lastTransform.scale * (zoomFactor ?? 1), ZOOM_MIN_VALUE, zoomMaxBounceValue));
    const scaleFactor = scale / this.lastTransform.scale;
    const offsetX = Math.abs(Math.min(this.lastTransform.x, 0));
    const offsetY = Math.abs(Math.min(this.lastTransform.y, 0));

    this.lastZoomCenter = {
      x: currentCenterX,
      y: currentCenterY
    };

    const scaledCenterX = offsetX + initialCenterX;
    const scaledCenterY = offsetY + initialCenterY;

    const {scaleOffsetX, scaleOffsetY} = this.calculateScaleOffset({x: scaledCenterX, y: scaledCenterY, scale: scaleFactor});

    const [transform] = this.calculateOffsetBoundaries({
      x: this.lastTransform.x + scaleOffsetX + dragOffsetX,
      y: this.lastTransform.y + scaleOffsetY + dragOffsetY,
      scale
    });

    this.setTransform(transform);
  };

  protected changeZoomByPosition(x: number, y: number, scale: number) {
    const {scaleOffsetX, scaleOffsetY} = this.calculateScaleOffset({x, y, scale});
    const transform = this.calculateOffsetBoundaries({
      x: scaleOffsetX,
      y: scaleOffsetY,
      scale
    })[0];

    this.setTransform(transform);
  }

  protected setTransform(transform: Transform) {
    this.transform = transform;
    this.changeZoom(transform.scale);
  }

  protected calculateScaleOffset({x, y, scale}: {
    x: number,
    y: number,
    scale: number
  }) {
    return {
      scaleOffsetX: x - scale * x,
      scaleOffsetY: y - scale * y
    };
  }

  protected toggleZoom(enable?: boolean) {
    const isVisible = this.isZooming;
    const auto = enable === undefined;
    if(this.zoomElements.rangeSelector.mousedown || this.ctrlKeyDown) {
      enable = true;
    }

    enable ??= !isVisible;

    if(isVisible === enable) {
      return;
    }

    const zoomIcon: Icon = !enable ? 'zoomin' : 'zoomout';
    replaceButtonIcon(this.buttons.zoomin, zoomIcon);
    const labelKey = getIconButtonLabelKey(zoomIcon);
    if(labelKey) _i18n(this.buttons.zoomin, labelKey, undefined, 'aria-label');
    this.zoomElements.container.classList.toggle('is-visible', this.isZooming = enable);
    if(Modes.a11y) {
      const {container} = this.zoomElements;
      if(!enable && container.contains(container.ownerDocument.activeElement)) {
        this.buttons.zoomin.focus({preventScroll: true});
      }
      container.inert = !enable;
    }
    this.wholeDiv.classList.toggle('is-zooming', enable);

    if(auto || !enable) {
      const zoomValue = enable ? this.transform.scale : ZOOM_INITIAL_VALUE;
      this.setZoomValue(zoomValue);
      this.zoomElements.rangeSelector.setProgress(zoomValue);
    }

    this.updateVideoControlsLock();
  }

  protected addZoomStep(add: boolean) {
    this.addZoom(ZOOM_STEP * (add ? 1 : -1));
  }

  protected resetZoom() {
    this.setTransform({
      x: 0,
      y: 0,
      scale: ZOOM_INITIAL_VALUE
    });
  }

  protected changeZoom(value = this.transform.scale) {
    this.transform.scale = value;
    this.zoomElements.rangeSelector.setProgress(value);
    this.setZoomValue(value);
  }

  protected addZoom(value: number) {
    this.lastTransform = this.transform;
    this.onZoom({
      zoomAdd: value,
      currentCenterX: 0,
      currentCenterY: 0,
      initialCenterX: 0,
      initialCenterY: 0,
      dragOffsetX: 0,
      dragOffsetY: 0
    });
    this.lastTransform = this.transform;
    this.clampZoomDebounced();
  }

  protected getZoomBounce() {
    return this.isGesturingNow && IS_TOUCH_SUPPORTED ? 50 : 0;
  }

  protected calculateOffsetBoundaries = (
    {x, y, scale}: Transform,
    offsetTop = 0
  ): [Transform, boolean, boolean] => {
    if(!this.initialContentRect) return [{x, y, scale}, true, true];
    let inBoundsX = true;
    let inBoundsY = true;

    const {minX, maxX, minY, maxY} = this.getZoomBoundaries(scale, offsetTop);

    inBoundsX = isBetween(x, maxX, minX);
    x = clamp(x, maxX, minX);

    inBoundsY = isBetween(y, maxY, minY);
    y = clamp(y, maxY, minY);

    return [{x, y, scale}, inBoundsX, inBoundsY];
  };

  protected getZoomBoundaries(scale = this.transform.scale, offsetTop = 0) {
    if(!this.initialContentRect) {
      return {minX: 0, maxX: 0, minY: 0, maxY: 0};
    }

    const centerX = (windowSize.width - windowSize.width * scale) / 2;
    const centerY = (windowSize.height - windowSize.height * scale) / 2;

    const rect = this.getDisplayRect();
    const minX = Math.max(-rect.left * scale, centerX);
    const maxX = windowSize.width - rect.right * scale;

    const minY = Math.max(-rect.top * scale + offsetTop, centerY);
    const maxY = windowSize.height - rect.bottom * scale;

    return {minX, maxX, minY, maxY};
  }

  protected setZoomValue = (value = this.transform.scale) => {
    this.initialContentRect ??= this.content.media.getBoundingClientRect();

    if(value === ZOOM_INITIAL_VALUE) {
      this.transform.x = 0;
      this.transform.y = 0;
    }

    this.applyMoversTransform(value);

    this.zoomElements.btnOut.classList.toggle('inactive', value <= ZOOM_MIN_VALUE);
    this.zoomElements.btnIn.classList.toggle('inactive', value >= ZOOM_MAX_VALUE);

    this.toggleZoom(value !== ZOOM_INITIAL_VALUE);
  };

  protected applyMoversTransform(scaleValue = this.transform.scale) {
    this.moversContainer.style.transform = this.buildMoversTransform(scaleValue);
  }

  // zoom/pan are the OUTER (screen-space) transforms and rotate+refit the INNER one, around the media's own center, so a drag
  // maps to on-screen axes when rotated. The rotate wrapper is always emitted (identity at 0°), so the first turn
  // interpolates function by function instead of matrix-decomposing from a bare zoom, which slid the image off
  protected buildMoversTransform(scaleValue = this.transform.scale) {
    const {x, y} = this.transform;
    const fit = this.getRotationFitScale();
    const {x: cx, y: cy} = this.getMediaCenter();
    return `translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, 0px) scale(${scaleValue.toFixed(3)}) ` +
      `translate(${cx.toFixed(3)}px, ${cy.toFixed(3)}px) rotate(${this.rotation}deg) scale(${fit.toFixed(5)}) translate(${(-cx).toFixed(3)}px, ${(-cy).toFixed(3)}px)`;
  }

  protected getMediaCenter() {
    const rect = this.initialContentRect ?? this.content.media.getBoundingClientRect();
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2
    };
  }

  protected getRotationFitScale(rotation = this.rotation) {
    const normalized = ((rotation % 360) + 360) % 360;
    if(normalized !== 90 && normalized !== 270) {
      return 1;
    }

    const rect = this.initialContentRect ?? this.content.media.getBoundingClientRect();
    const {width, height} = rect;
    if(!width || !height) {
      return 1;
    }

    const box = this.mediaBoxSize;
    return Math.min(box.width / height, box.height / width);
  }

  protected getDisplayRect(): DOMRectMinified & {width: number, height: number} {
    const rect = this.initialContentRect ?? this.content.media.getBoundingClientRect();
    if(!this.rotation) {
      return rect;
    }

    const normalized = ((this.rotation % 360) + 360) % 360;
    const swap = normalized === 90 || normalized === 270;
    const fit = this.getRotationFitScale();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const width = (swap ? rect.height : rect.width) * fit;
    const height = (swap ? rect.width : rect.height) * fit;
    return {
      left: cx - width / 2,
      right: cx + width / 2,
      top: cy - height / 2,
      bottom: cy + height / 2,
      width,
      height
    };
  }

  protected rotateMedia() {
    // prime only on the first transform application (no inline transform yet): an identity-structured transform makes the first
    // turn interpolate function by function; re-priming mid-flight would snap a still-animating turn to its target
    if(!this.moversContainer.style.transform) {
      this.moversContainer.classList.add('no-transition');
      this.applyMoversTransform();
      void this.moversContainer.offsetLeft;
      this.moversContainer.classList.remove('no-transition');
    }

    this.rotation -= 90;
    this.applyMoversTransform();
    this.updateRotationStyle();
    this.updateVideoControlsLock();
  }

  /** What a layer drawn inside the turned media needs to stand upright on the screen (the video's subtitles) */
  protected updateRotationStyle() {
    const video = this.getShownVideo();
    // The rotate button is there before the video's size is.
    if(video && !video.videoWidth && this.rotation) {
      video.addEventListener('loadedmetadata', () => this.updateRotationStyle(), {once: true});
    }
    this.wholeDiv.style.setProperty('--media-rotation', `${this.rotation}deg`);
    this.wholeDiv.style.setProperty('--media-ratio', String(video ? (video.videoWidth / video.videoHeight || 1) : 1));
    this.wholeDiv.classList.toggle('is-quarter-turned', this.rotation % 180 !== 0);
  }

  protected isRotated() {
    return (((this.rotation % 360) + 360) % 360) !== 0;
  }

  protected updateVideoControlsLock() {
    if(!this.videoPlayer) {
      return;
    }

    this.videoPlayer.lockControls(this.isZooming || this.isRotated() ? false : undefined);
  }

  /** Handhelds get every action in the topbar's menu; on a desktop only the `menuOnly` ones, which have no icon of their own, go in a ⋮ beside the icons */
  protected setBtnMenuToggle(buttons: ButtonMenuItemOptionsVerifiable[], menuOnly: ButtonMenuItemOptionsVerifiable[] = []) {
    const btnMenuToggle = ButtonMenuToggle({buttonOptions: {onlyMobile: true}, direction: 'bottom-left', buttons, ...this.slideMenu.toggle()});
    this.topbar.append(btnMenuToggle);

    if(menuOnly.length) {
      const btnMore = ButtonMenuToggle({buttonOptions: {noRipple: true}, direction: 'bottom-left', buttons: menuOnly, ...this.slideMenu.toggle()});
      btnMore.classList.add('hide');
      this.buttons.close.before(btnMore);
      this.updateMoreMenu = createButtonMenuVisibility(btnMore, menuOnly);
    }
  }

  /** News can open the viewer before any chat has created a download queue. */
  protected getDownloadQueueId() {
    return hotReloadGuard.appImManager.chat?.bubbles?.lazyLoadQueue?.queueId;
  }

  /** The slide the shown menu was opened on, while it is still shown: what an action only a menu has acts on */
  protected getMenuTarget() {
    return this.slideMenu.target();
  }

  /** The `<video>` the viewer shows, once it is there: never the previous slide's, while paging */
  protected getShownVideo() {
    return getShownVideo(this.content.mover, this.videoPlayer?.video);
  }

  /** What Escape and Back do to the viewer: a live stream's outlives an account switch. */
  public getNavigationItem() {
    return this.navigationItem;
  }

  protected isOpeningFlight() {
    return !!this.content.mover?.parentElement?.classList.contains('is-flying');
  }

  /** Closes it from outside (an account switch) even mid-animation, which `close` refuses: once it is over. */
  private async whenIdle() {
    while(this.setMoverAnimationPromise && !this.closing) {
      await this.setMoverAnimationPromise.catch(noop);
    }
  }

  public async closeWhenIdle() {
    await this.whenIdle();
    return this.close();
  }

  private watchPip(video: HTMLVideoElement) {
    const pipListeners = appMediaPlaybackController.setPictureInPicture(video);
    // * a viewer opened since has taken the place of this one in `window.appMediaViewer`, where the closing of the app looks
    const close = () => {
      void this.closeWhenIdle().catch(noop);
      // * the browser keeps the window, with the last frame, for a video with no source and out of the page
      concealVideo(video);
    };
    pipListeners.add(rootScope)('app_locked', close);
    pipListeners.add(rootScope)('account_switched', close);
  }

  public close(e?: MouseEvent) {
    this.disposeSolid?.();

    if(e) {
      cancelEvent(e);
    }

    if(this.closing) {
      return this.setMoverAnimationPromise ?? Promise.resolve();
    }

    if(this.setMoverAnimationPromise) return Promise.reject();

    this.closing = true;
    this.swipeHandler?.removeListeners();
    this.focusTrap?.release();

    if(this.navigationItem) {
      appNavigationController.removeItem(this.navigationItem);
    }

    this.lazyLoadQueue.clear();
    this.author.avatarMiddlewareHelper?.destroy();

    const promise = this.setMoverToTarget(this.target?.element, true).then(({onAnimationEnd}) => onAnimationEnd);

    this.listLoader.reset();
    (this.listLoader as SearchListLoader<any>).cleanup && (this.listLoader as SearchListLoader<any>).cleanup();
    this.setMoverPromise = null;
    this.tempId = -1;
    if((window as any).appMediaViewer === this) {
      (window as any).appMediaViewer = undefined;
    }

    this.removeGlobalListeners();

    promise.finally(() => {
      this.sourceFloatings.reveal();
      this.wholeDiv.remove();
      this.toggleOverlay(false);
      this.middlewareHelper.destroy();
      // only when the focus went with the viewer: an action may have sent it somewhere on purpose
      const focused = this.returnFocusTo?.ownerDocument.activeElement;
      if(this.returnFocusTo?.isConnected && (!focused || focused === this.returnFocusTo.ownerDocument.body)) {
        this.returnFocusTo.focus({preventScroll: true});
      }
    });

    return promise;
  }

  protected isCovered() {
    return overlayCounter.overlaysActive > this.overlayDepth;
  }

  protected toggleOverlay(active: boolean) {
    if(!!this.overlayDepth === active) {
      return;
    }

    overlayCounter.isDarkOverlayActive = active;
    this.overlayDepth = active ? overlayCounter.overlaysActive : 0;
    animationIntersector.checkAnimations2(active);
  }

  protected toggleGlobalListeners(active: boolean) {
    if(active) this.setGlobalListeners();
    else this.removeGlobalListeners();
  }

  protected removeGlobalListeners() {
    getAppWindow().removeEventListener('keydown', this.onKeyDown);
    getAppWindow().removeEventListener('keyup', this.onKeyUp);
    mediaSizes.removeEventListener('resize', this.applyLayoutVariables);
  }

  protected setGlobalListeners() {
    // the viewer opens in whichever window the app is in (the tab or Document PiP): a main-`window` listener is dead in the PiP
    getAppWindow().addEventListener('keydown', this.onKeyDown);
    getAppWindow().addEventListener('keyup', this.onKeyUp);
    mediaSizes.addEventListener('resize', this.applyLayoutVariables);
  }

  public setMediaTimestamp(timestamp: number) {
    this.videoPlayer?.setTimestamp(timestamp);
  }

  onClick = (e: MouseEvent) => {
    const target = e.target as HTMLElement;
    if(findUpClassName(target, 'popup')) {
      return;
    }

    if(this.ignoreNextClick) {
      this.ignoreNextClick = undefined;
      return;
    }

    if(this.setMoverAnimationPromise) return;

    if(target.tagName === 'A') return;
    if(!findUpClassName(target, 'admin-popup-container')) {
      cancelEvent(e);
    }

    if(mediaSizes.isMobile && !this.videoPlayer && !findUpClassName(target, 'media-viewer-topbar') && !findUpClassName(target, 'media-viewer-caption') && !findUpClassName(target, 'btn-menu')) {
      this.wholeDiv.classList.toggle('chrome-hidden');
      return;
    }

    if(isTouchPress()) {
      if(this.highlightSwitchersTimeout) {
        clearTimeout(this.highlightSwitchersTimeout);
      } else {
        this.wholeDiv.classList.add('highlight-switchers');
      }

      this.highlightSwitchersTimeout = window.setTimeout(() => {
        this.wholeDiv.classList.remove('highlight-switchers');
        this.highlightSwitchersTimeout = 0;
      }, 3e3);

      return;
    }

    if(hasMouseMovedSinceDown(e)) {
      return;
    }

    const isZooming = this.isZooming && false;
    // 'media-viewer-topbar' covers the handheld close button (in .media-viewer-topbar-left): it must not be read as a background tap, which sends a live stream to PiP
    const classNames = ['admin-popup-container', 'ckin__player', 'media-viewer-buttons', 'media-viewer-author', 'media-viewer-caption', 'zoom-container', 'media-viewer-topbar'];
    if(isZooming) {
      classNames.push('media-viewer-movers');
    }

    const hasClickedSomething = classNames.some((s) => !!findUpClassName(target, s));
    if(!hasClickedSomething && this.live && !mediaSizes.isMobile && document.pictureInPictureEnabled) {
      this.videoPlayer?.requestPictureInPicture();
      return;
    }

    if(/* target === this.mediaViewerDiv */!hasClickedSomething || (!isZooming && (target.tagName === 'IMG' || target.tagName === 'image'))) {
      this.close();
    }
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if(this.isCovered() || (Modes.a11y && contextMenuController.isOpened())) {
      return;
    }

    const key = e.key;

    const inlineKeys = getInlineArrowKeys();
    if(
      Modes.a11y &&
      (key === inlineKeys.next || key === inlineKeys.previous) &&
      (e.target as HTMLElement).closest?.('input[type="range"], [role="slider"]')
    ) {
      return;
    }

    let good = true;
    if(key === inlineKeys.next) {
      !this.isZooming && this.buttons.next.click();
    } else if(key === inlineKeys.previous) {
      !this.isZooming && this.buttons.prev.click();
    } else if((key === '-' || key === '=' || key === '+') && (e.ctrlKey || isModKeyPressed(e)) && !e.altKey) {
      this.addZoomStep(key !== '-');
    } else {
      good = false;
    }

    if(e.ctrlKey || e.metaKey) {
      this.ctrlKeyDown = true;
    }

    if(good) {
      cancelEvent(e);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    if(this.isCovered()) {
      return;
    }

    if(!(e.ctrlKey || e.metaKey)) {
      this.ctrlKeyDown = false;

      if(this.isZooming) {
        this.setZoomValue();
      }
    }
  };

  private resolveSourceTarget(target: HTMLElement | null | undefined, closing: boolean): {
    sourceElement: HTMLElement,
    sourceRect: DOMRectEditable,
    skipSourceClip?: boolean
  } | undefined {
    if(!target || target === this.content.media || !target.isConnected) {
      return;
    }

    if(findUpAvatar(target) || target.classList.contains('grid-item')) {
      return {sourceElement: target, sourceRect: target.getBoundingClientRect()};
    }

    if(target.classList.contains('profile-avatars-avatar')) {
      const container = findUpClassName(target, 'profile-avatars-container');
      if(!container) {
        return;
      }

      const containerRect = container.getBoundingClientRect();
      if(closing && target.getBoundingClientRect().left !== containerRect.left) {
        return;
      }

      return {sourceElement: container, sourceRect: cloneDOMRect(containerRect), skipSourceClip: true};
    }

    if(!target.parentElement) {
      return;
    }

    return {sourceElement: target.parentElement, sourceRect: target.getBoundingClientRect()};
  }

  private getFlightOrigin(
    source: ReturnType<AppMediaViewerBase<ContentAdditionType, ButtonsAdditionType, TargetType>['resolveSourceTarget']>,
    targetRect: DOMRectEditable,
    closing = false
  ) {
    return source && getMediaFlightOrigin({
      sourceElement: source.sourceElement,
      sourceRect: source.sourceRect,
      targetRect,
      clip: true,
      closing,
      skipSourceClip: source.skipSourceClip,
      useFadeMask: true
    });
  }

  private createMoverSnapshot(target: HTMLElement | null | undefined, rect: DOMRectEditable): HTMLElement | undefined {
    if(!target) {
      return;
    }

    // The live stream's background is the stream frame blurred, so it is always copied
    const snapshot = snapshotRenderedMedia(target, {
      width: rect.width,
      height: rect.height,
      devicePixelRatio: this.live ? 1 : window.devicePixelRatio,
      alwaysCopy: this.live,
      processCanvas: this.live ? (context, canvas) => boxBlurCanvasRGB(context, 0, 0, canvas.width, canvas.height, 8, 2) : undefined
    });

    let mediaElement: HTMLElement | undefined = cloneRenderedMediaSnapshot(snapshot, {
      allowConnectedCanvas: target === this.content.media,
      allowPendingImage: true
    });

    if(!mediaElement && (target.tagName === 'DIV' || findUpAvatar(target))) {
      const images = Array.from(target.querySelectorAll('img'));
      const image = images.pop();
      mediaElement = image && copyUsableRenderedImage(image, true);
      if(!mediaElement) {
        const avatar = target.querySelector('.avatar[data-color]');
        if(avatar) {
          const clone = avatar.cloneNode(true) as HTMLElement;
          clone.textContent = '';
          mediaElement = clone;
        }
      }
    }

    if(mediaElement instanceof HTMLImageElement) {
      mediaElement.classList.add('thumbnail');
      if(!mediaElement.hasAttribute('alt')) mediaElement.alt = '';
    }

    return mediaElement;
  }

  private async waitForMoverReady(
    mover: HTMLElement,
    mediaElement: HTMLElement | undefined,
    waitFrames: boolean,
    target?: HTMLElement | null,
    rect?: DOMRectEditable
  ) {
    if(mediaElement instanceof HTMLImageElement) {
      await mediaElement.decode().catch(() => {
        if(mediaElement.naturalWidth) {
          return;
        }

        // a revocable blob URL can die between snapshot selection and decode while the source <img> still holds its decoded bitmap
        const fallback = target?.isConnected && rect && cloneRenderedMediaSnapshot(snapshotRenderedMedia(target, {
          width: rect.width,
          height: rect.height,
          alwaysCopy: true
        }));
        if(fallback instanceof HTMLCanvasElement && mediaElement.isConnected) {
          mediaElement.replaceWith(fallback);
        } else {
          mediaElement.remove();
        }
      });
    }

    if(waitFrames) {
      await doubleRaf();
    }

    return mover.isConnected && !this.closing;
  }

  private settleMoverToCenter(wrapper: HTMLElement, mover: HTMLElement, clearFlight = false) {
    mover.classList.remove('moving', 'opening');
    if(clearFlight) {
      this.clearFlightState(wrapper, mover);
    }

    mover.classList.add('center');
    applyWithoutTransition([mover], () => {
      this.refitMediaToViewport();
      this.applyCenterStyles(mover);
    });
    wrapper.classList.add('is-open');
  }

  private clearFlightState(wrapper: HTMLElement, mover: HTMLElement) {
    wrapper.classList.remove('is-flying', 'is-in-place', 'is-closing');
    applyMediaFlightStyle(wrapper);
    mover.classList.remove('is-fading-out');
  }

  protected async setMoverToTarget(target: HTMLElement | null | undefined, closing = false, fromRight = 0) {
    this.dispatchEvent('setMoverBefore');

    // geometry reads before source-overlay style writes: hiding the floating labels first forced an extra flush on the cold open path
    const sourceTarget = target;
    const mover = this.content.mover;
    const wrapper = mover.parentElement!;
    const wasActive = fromRight !== 0;
    const animationLevel = liteMode.getAnimationLevel();

    const deferred = this.setMoverAnimationPromise = deferredPromise<void>();
    const ret = {onAnimationEnd: deferred};

    deferred.finally(() => {
      this.dispatchEvent('setMoverAfter');

      if(this.setMoverAnimationPromise === deferred) {
        this.setMoverAnimationPromise = null;
      }
    });

    if(closing) {
      const zoom = this.isZooming ? this.transform.scale : ZOOM_INITIAL_VALUE;
      const zoomedClose = zoom !== 1;
      const closeRotation = this.rotation;
      const rotatedClose = closeRotation !== 0;
      const baseRect = this.content.media.getBoundingClientRect();

      const wasShown = this.wholeDiv.classList.contains('active');
      const source = wasShown && animationLevel === 2 && HAS_REGISTERED_MEDIA_FLIGHT ?
        this.resolveSourceTarget(target, true) :
        undefined;
      const origin = this.getFlightOrigin(source, baseRect, true);
      const inPlace = !origin;
      const delay = wasShown && animationLevel > 0 ? OPEN_TRANSITION_TIME : 0;

      let closeTransitionPromise: Promise<boolean>;
      if(inPlace) {
        closeTransitionPromise = this.waitForMoverTransition(mover, delay, 'opacity');
        mover.classList.add('is-fading-out');
        this.toggleWholeActive(false);
      } else {
        const player = mover.querySelector('.ckin__player');
        if(player) {
          const video = player.querySelector('video');
          if(video) {
            video.pause();
            player.replaceWith(video);
          }
        }

        let flightTarget: MediaFlightTarget | undefined;
        if(zoomedClose || rotatedClose) {
          // closing while zoomed/rotated: moversContainer cannot animate to a target matrix while the wrapper clips in viewport space,
          // so its visual state is transferred to the flight's progress=1 endpoint synchronously and moversContainer reset to identity
          const cx = centerX(baseRect);
          const cy = centerY(baseRect);
          const fit = rotatedClose ? this.getRotationFitScale(closeRotation) : 1;
          flightTarget = {
            x: this.transform.x + (zoom - 1) * cx,
            y: this.transform.y + (zoom - 1) * cy,
            scale: zoom * fit,
            targetRotation: closeRotation,
            originRotation: Math.round(closeRotation / 360) * 360
          };
        }

        applyMediaFlightStyle(wrapper, origin, flightTarget);
        const resetTargets = [mover, ...(zoomedClose || rotatedClose ? [this.moversContainer] : [])];
        applyWithoutTransition(resetTargets, () => {
          mover.classList.remove('center', 'moving', 'opening');
          this.clearCenterStyles(mover);
          mover.style.transform = '';
          this.applyFlightTargetBox(mover, baseRect);
          wrapper.classList.add('is-flying', 'is-open');
          wrapper.classList.remove('is-in-place', 'is-closing');
          if(zoomedClose || rotatedClose) {
            this.moversContainer.style.transform = '';
          }
          // commit progress=1 as the before-change style of the registered property before flipping to 0
          void getComputedStyle(wrapper).getPropertyValue(MEDIA_FLIGHT_PROGRESS_PROPERTY);
        });

        closeTransitionPromise = this.waitForMoverTransition(wrapper, delay, MEDIA_FLIGHT_PROGRESS_PROPERTY);
        wrapper.classList.add('is-closing');
        wrapper.classList.remove('is-open');
        this.toggleWholeActive(false);
      }

      void closeTransitionPromise.then((completed) => {
        if(!completed) {
          deferred.resolve();
          return;
        }

        mover.replaceChildren();
        mover.classList.remove('moving', 'hiding', 'center');
        this.clearFlightState(wrapper, mover);
        wrapper.classList.remove('is-open');
        mover.style.cssText = 'visibility: hidden; width: 1px; height: 1px;';
        this.sourceFloatings.reveal();

        deferred.resolve();
      });

      mover.classList.remove('opening');

      return ret;
    }

    mover.replaceChildren();
    const containerRect = this.content.media.getBoundingClientRect();
    const source = this.resolveSourceTarget(target, false);
    const mediaElement = this.createMoverSnapshot(target, source?.sourceRect ?? containerRect);
    if(mediaElement) {
      mover.append(mediaElement);
    }

    if(wasActive) {
      if(sourceTarget) {
        this.sourceFloatings.hide(sourceTarget);
      }

      this.setMoverSize(mover, containerRect);

      if(animationLevel < 2) {
        mover.style.visibility = '';
        this.settleMoverToCenter(wrapper, mover);
        deferred.resolve();
        return ret;
      }

      const startLeft = (fromRight === 1) !== isDocumentRTL() ? windowSize.width : -containerRect.width;
      mover.style.left = '0px';
      mover.style.top = '0px';
      mover.style.transform = `translate3d(${startLeft}px,${containerRect.top}px,0)`;
      mover.style.visibility = '';
      mover.classList.add('opening');

      await doubleRaf();
      if(!mover.isConnected || this.closing) {
        deferred.resolve();
        return ret;
      }

      mover.classList.add('moving');
      const openTransitionPromise = this.waitForMoverTransition(mover, MOVE_TRANSITION_TIME, 'transform');
      mover.style.transform = `translate3d(${containerRect.left}px,${containerRect.top}px,0)`;

      void openTransitionPromise.then((completed) => {
        if(!completed) {
          deferred.resolve();
          return;
        }

        this.settleMoverToCenter(wrapper, mover);
        deferred.resolve();
      });

      return ret;
    }

    let origin = animationLevel === 2 && HAS_REGISTERED_MEDIA_FLIGHT ?
      this.getFlightOrigin(source, containerRect) :
      undefined;
    let inPlace = !origin;

    this.applyFlightTargetBox(mover, containerRect);
    mover.style.transform = '';
    applyMediaFlightStyle(wrapper, origin);
    wrapper.classList.add('is-flying');
    wrapper.classList.toggle('is-in-place', inPlace);
    wrapper.classList.remove('is-open', 'is-closing');
    mover.classList.add('opening');
    mover.style.visibility = '';

    // wait until the snapshot is decoded and the origin frame is committed before showing the viewer
    const ready = await this.waitForMoverReady(mover, mediaElement, animationLevel > 0, target, source?.sourceRect ?? containerRect);
    if(!ready || this.isAskedTooLate()) {
      if(this.setMoverAnimationPromise === deferred) {
        this.setMoverAnimationPromise = null;
      }
      deferred.resolve();
      if(!this.closing) {
        void this.close().catch(noop);
      }
      return ret;
    }

    this.applyLayoutPadding();
    this.refitMediaToViewport();
    const freshContainerRect = this.content.media.getBoundingClientRect();
    this.applyFlightTargetBox(mover, freshContainerRect);

    if(!inPlace) {
      const freshSource = this.resolveSourceTarget(target, false);
      const freshOrigin = this.getFlightOrigin(freshSource, freshContainerRect);
      if(freshOrigin) {
        origin = freshOrigin;
        applyMediaFlightStyle(wrapper, origin);
      } else {
        inPlace = true;
        wrapper.classList.add('is-in-place');
        applyMediaFlightStyle(wrapper);
      }
    }

    if(sourceTarget) {
      this.sourceFloatings.hide(sourceTarget);
    }

    this.toggleWholeActive(true);

    // after it is shown: a hidden element cannot take the focus
    if(this.returnFocusTo) {
      this.wholeDiv.tabIndex = -1;
      this.wholeDiv.setAttribute(FOCUS_TRAP_ATTACHED_ATTRIBUTE, '');
      this.wholeDiv.focus({preventScroll: true});
      (this.focusTrap ??= createViewerFocusTrap(this.wholeDiv)).hold(this.returnFocusTo);
    }

    const delay = animationLevel > 0 ? OPEN_TRANSITION_TIME : 0;
    const transitionEl = inPlace ? mover : wrapper;
    const transitionProperty = inPlace ? 'opacity' : MEDIA_FLIGHT_PROGRESS_PROPERTY;
    const openTransitionPromise = this.waitForMoverTransition(transitionEl, delay, transitionProperty);
    wrapper.classList.add('is-open');

    void openTransitionPromise.then((completed) => {
      if(!completed && (this.closing || this.content.mover !== mover || !mover.isConnected)) {
        this.clearFlightState(wrapper, mover);
        deferred.resolve();
        return;
      }

      this.settleMoverToCenter(wrapper, mover, true);
      deferred.resolve();
    });

    return ret;
  }

  private waitForMoverTransition(mover: HTMLElement, duration: number, propertyName: string) {
    this.cancelMoverTransition(mover);
    if(!duration) {
      return Promise.resolve(true);
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timeout = 0;
      let running = false;

      const finish = (completed: boolean) => {
        if(settled) return;
        settled = true;
        clearTimeout(timeout);
        mover.removeEventListener('transitionrun', onTransitionRun);
        mover.removeEventListener('transitionend', onTransitionEnd);
        mover.removeEventListener('transitioncancel', onTransitionCancel);
        if(this.moverTransitionCancels.get(mover) === cancel) {
          this.moverTransitionCancels.delete(mover);
        }
        resolve(completed);
      };
      const cancel = () => finish(false);
      const isMoverProperty = (event: TransitionEvent) => event.target === mover && event.propertyName === propertyName;
      const onTransitionRun = (event: TransitionEvent) => {
        if(isMoverProperty(event)) running = true;
      };
      const onTransitionEnd = (event: TransitionEvent) => {
        if(isMoverProperty(event)) finish(true);
      };
      // a mover moved aside while still moving replaces that transition and the cancel of the old one comes first: only a cancel of
      // the transition waited for counts, or a paging pressed twice left its mover behind (moveTheMover)
      const onTransitionCancel = (event: TransitionEvent) => {
        if(running && isMoverProperty(event)) finish(false);
      };

      this.moverTransitionCancels.set(mover, cancel);
      mover.addEventListener('transitionrun', onTransitionRun);
      mover.addEventListener('transitionend', onTransitionEnd);
      mover.addEventListener('transitioncancel', onTransitionCancel);
      // a transition may not be created when the start and end values are equal: a short fallback timeout, transitionend for the normal path
      timeout = window.setTimeout(() => finish(true), duration + 100);
    });
  }

  private cancelMoverTransition(mover: HTMLElement) {
    this.moverTransitionCancels.get(mover)?.();
  }

  protected toggleWholeActive(active: boolean) {
    if(active) {
      this.wholeDiv.classList.remove('backwards');
      this.wholeDiv.classList.add('active');
    } else {
      this.wholeDiv.classList.add('backwards');
      this.wholeDiv.classList.remove('active');
    }
  }

  protected removeCenterFromMover(mover: HTMLElement) {
    if(mover.classList.contains('center')) {
      const rect = this.content.media.getBoundingClientRect();
      mover.style.transition = 'none';
      mover.style.transform = `translate3d(${rect.left}px,${rect.top}px,0)`;
      mover.classList.remove('center');
      this.clearCenterStyles(mover);
      if(mediaSizes.isMobile) {
        this.setMoverSize(mover, rect);
      }
      void mover.offsetLeft;
      mover.style.transition = '';
    }
  }

  protected moveTheMover(mover: HTMLElement, toLeft = true) {
    if(Modes.a11y) {
      if(mover.contains(mover.ownerDocument.activeElement)) {
        this.wholeDiv.focus({preventScroll: true});
      }
      mover.inert = true;
    }

    if(!liteMode.isAvailable('motion')) {
      this.cancelMoverTransition(mover);
      mover.middlewareHelper?.destroy();
      (mover.parentElement || mover).remove();
      return;
    }

    const windowW = windowSize.width;

    this.removeCenterFromMover(mover);

    mover.classList.add('moving');

    const rect = mover.getBoundingClientRect();
    const x = toLeft ? -rect.width : windowW;
    const newTransform = mover.style.transform.includes('translate3d(') ?
      mover.style.transform.replace(/translate3d\((.+?),/, (match, p1) => match.replace(p1, x + 'px')) :
      `translate3d(${x}px,${rect.top}px,0)`;

    const transitionPromise = this.waitForMoverTransition(mover, MOVE_TRANSITION_TIME, 'transform');
    mover.style.transform = newTransform;

    void transitionPromise.then(() => {
      mover.middlewareHelper?.destroy();
      (mover.parentElement || mover).remove();
    });
  }

  protected setNewMover() {
    const wrapper = document.createElement('div');
    wrapper.classList.add(MEDIA_VIEWER_CLASSNAME + '-mover-wrapper');

    const newMover = document.createElement('div');
    newMover.classList.add('media-viewer-mover');
    // display:none made will-change ineffective until the first animation frame
    newMover.style.cssText = 'visibility: hidden; width: 1px; height: 1px;';
    newMover.middlewareHelper = this.middlewareHelper.get().create();
    wrapper.appendChild(newMover);
    this.moversContainer.appendChild(wrapper);

    return this.content.mover = newMover;
  }

  protected updateMediaSource(target: HTMLElement, url: string, tagName: 'video' | 'img') {
    const el = target.tagName.toLowerCase() === tagName ? target : target.querySelector(tagName) as HTMLElement;
    if(el && !findUpClassName(target, 'document')) {
      if(findUpClassName(target, 'attachment')) {
        // two parentElements because element can be contained in aspecter
        const preloader = target.parentElement?.parentElement?.querySelector('.preloader-container') as HTMLElement | null;
        if(preloader) {
          if(tagName === 'video') {
            if(preloader.classList.contains('manual')) {
              preloader.click();
            }

            return;
          }

          preloader.remove();
        }
      }

      if((el as HTMLImageElement).getAttribute('src') !== url) {
        renderImageFromUrl(el, url);
      }

      if(el.classList.contains('thumbnail') && el.parentElement?.classList.contains('media-container-aspecter')) {
        el.classList.remove('thumbnail');
      }
    }
  }

  protected setAuthorInfo(fromId: PeerId | string, timestamp: number, accountNumber?: ActiveAccountNumber) {
    const isPeerId = fromId.isPeerId();
    let wrapTitlePromise: Promise<HTMLElement> | HTMLElement;
    if(isPeerId) {
      wrapTitlePromise = wrapPeerTitle({
        peerId: fromId as PeerId,
        dialog: false,
        onlyFirstName: false,
        plainText: false,
        accountNumber
      });
    } else {
      const title = wrapTitlePromise = document.createElement('span');
      title.append(wrapEmojiText(fromId));
      title.classList.add('peer-title');
      setDirection(title);
    }

    const oldAvatar = this.author.avatarEl;
    const oldAvatarMiddlewareHelper = this.author.avatarMiddlewareHelper;
    const newAvatar = this.author.avatarEl = avatarNew({
      middleware: (this.author.avatarMiddlewareHelper = this.middlewareHelper.get().create()).get(),
      size: 44,
      peerId: fromId as PeerId || NULL_PEER_ID,
      peerTitle: isPeerId ? undefined : '' + fromId,
      accountNumber
    });

    newAvatar.node.classList.add(MEDIA_VIEWER_CLASSNAME + '-userpic');
    replaceContent(this.author.date, this.live ? i18n('Rtmp.MediaViewer.Streaming') : formatFullSentTime(timestamp));

    if(oldAvatar?.node && oldAvatar.node.parentElement) {
      oldAvatar.node.replaceWith(newAvatar.node);
    } else {
      this.author.container.prepend(newAvatar.node);
    }

    if(oldAvatar) {
      oldAvatar.node.remove();
      oldAvatarMiddlewareHelper?.destroy();
    }

    void Promise.resolve(newAvatar.readyThumbPromise).catch(() => {});
    return Promise.resolve(wrapTitlePromise).then((title) => {
      if(this.author.avatarEl === newAvatar) {
        replaceContent(this.author.nameEl, title);
      }
    });
  }

  /** The date line reads "<extra> • <date>"; the date is set anew for every media, so the extra goes on after it and replaces an older one */
  protected setDateExtra(content?: Node) {
    const dateEl = this.author?.date;
    if(!dateEl) return;

    dateEl.querySelector('.media-viewer-date-extra')?.remove();
    dateEl.querySelector('.media-viewer-date-dot')?.remove();

    if(!content) return;

    const extra = document.createElement('span');
    extra.classList.add('media-viewer-date-extra');
    extra.append(content);

    const dot = document.createElement('span');
    dot.classList.add('media-viewer-date-dot');

    dateEl.prepend(extra, dot);
  }

  protected getLayoutReserves(): {top: number, bottom: number} {
    if(mediaSizes.isMobile) {
      return {top: RESERVE_TOP_MOBILE, bottom: RESERVE_BOTTOM_MOBILE};
    }

    return {top: RESERVE_TOP_DESKTOP, bottom: RESERVE_BOTTOM_DESKTOP + this.getBottomChromeHeight()};
  }

  /** Room a subclass takes under the media on top of the caption's (the album strip); on handhelds everything floats over the media */
  protected getBottomChromeHeight() {
    return 0;
  }

  protected sourceFloatings = createSourceFloatings(OPEN_TRANSITION_TIME);

  // open-path callers use applyLayoutPadding instead: the open flow sizes by itself
  protected applyLayoutVariables = () => {
    this.initialContentRect = undefined;
    this.applyLayoutPadding();
    const mover = this.content.mover;
    if(mover && mover.classList.contains('center')) {
      this.refitMediaToViewport();
      this.applyCenterStyles(mover);
    }
  };

  protected applyLayoutPadding() {
    const {top, bottom} = this.getLayoutReserves();
    const cs = this.content.main.style;
    cs.paddingTop = `${top}px`;
    cs.paddingBottom = `${bottom}px`;
  }

  protected refitMediaToViewport() {
    const media = this.content.media;
    const w = this.mediaRefitSize?.width || parseFloat(media.style.width);
    const h = this.mediaRefitSize?.height || parseFloat(media.style.height);
    if(!w || !h) return;
    const {width: boxW, height: boxH} = this.mediaBoxSize;
    const noZoom = !mediaSizes.isMobile;
    const fit = calcImageInBox(w, h, boxW, boxH, noZoom);
    this.setMoverSize(media, fit);
    const mover = this.content.mover;
    if(mover) {
      this.setMoverSize(mover, fit);
    }
  }

  private setMoverSize(element: HTMLElement, size: {width: number, height: number}) {
    element.style.width = `${size.width}px`;
    element.style.height = `${size.height}px`;
  }

  private applyCenterOrigin(mover: HTMLElement) {
    const {top, bottom} = this.getLayoutReserves();
    mover.style.left = '50%';
    mover.style.top = `calc(50% + ${(top - bottom) / 2}px)`;
    return {top, bottom};
  }

  private applyFlightTargetBox(mover: HTMLElement, rect: DOMRectEditable) {
    // same anchor as applyCenterStyles so Chromium doesn't round fractional left/top to integer CSS px during flight and half-px once settled
    this.applyCenterOrigin(mover);
    this.setMoverSize(mover, rect);
  }

  protected applyCenterStyles(mover: HTMLElement) {
    const {top, bottom} = this.applyCenterOrigin(mover);
    const s = mover.style;
    s.transform = 'var(--media-viewer-center-translate)';
    s.maxWidth = '100vw';
    s.maxHeight = `calc(100vh - ${top + bottom}px)`;
    if(mediaSizes.isMobile) {
      s.width = '100%';
      s.height = '100%';
    }
  }

  // clears what applyCenterStyles set except transform (the caller's) and width/height (setMoverToTarget rewrites them right
  // after; clearing here adds a layout pass)
  protected clearCenterStyles(mover: HTMLElement) {
    const s = mover.style;
    s.left = '';
    s.top = '';
    s.maxWidth = '';
    s.maxHeight = '';
  }

  protected get mediaBoxSize(): MediaSize {
    const {width, height} = windowSize;
    const {top, bottom} = this.getLayoutReserves();
    return new MediaSize(
      width,
      height - top - bottom - this.extraHeightPadding
    );
  }

  protected removeQualityOptions() {
    this.downloadQualityMenuOptions.splice(0);
  }

  protected async loadQualityLevelsDownloadOptions(doc: MyDocument, tempId = this.tempId) {
    const managers = bindManagersToSession(this.managers);
    this.removeQualityOptions();

    const altDocs = await managers.appDocsManager.getAltDocsByDocument(doc.id);
    if(!altDocs) return;

    const filteredEntries = getQualityLevels(altDocs);
    if(!playsOverHls(filteredEntries)) return;

    const options: ButtonMenuItemOptionsVerifiable[] = await Promise.all(filteredEntries.map(async(entry) => {
      const doc = await managers.appDocsManager.getDoc(entry.id);
      const snappedHeight = snapQualityHeight(entry.w, entry.h);

      return ({
        regularText: ButtonMenuItemWithAuxiliaryText(`Hls.SaveIn${snappedHeight}`, formatBytes(doc.size ?? 0, 1)) as HTMLElement,
        onClick: (e) => {
          this.onDownloadClick(e, entry.id);
        }
      });
    }));

    if(this.tempId === tempId) {
      this.downloadQualityMenuOptions.push(...options);
      const smallest = filteredEntries.reduce((a, b) => a.bandwidth < b.bandwidth ? a : b);
      const rendition = altDocs.find((doc) => doc.id === smallest.id);
      if(rendition?.supportsStreaming && smallest.url) return {url: getDocumentURL(rendition), playlist: smallest.url};
    }
  }

  /** An open by a session that is over or leaving would stand over the next account; a live stream's viewer holds the stream's own managers and goes on */
  protected isAskedTooLate() {
    const session = getSessionOf(this.managers);
    if(!session || !isSessionLeaving(session)) {
      return false;
    }

    console.debug('[media viewer] not opened: its account session is over');
    return true;
  }

  protected async _openMedia({
    media,
    mediaThumbnail,
    timestamp,
    fromId,
    fromRight,
    target,
    reverse = false,
    prevTargets = [],
    nextTargets = [],
    message,
    mediaTimestamp,
    setupPlayer,
    onCanPlay,
    onMoverSet,
    onBuffering,
    noAuthor,
    liveStreamAccount
  }: {
    media: MyDocument | MyPhoto | InputGroupCall.inputGroupCall,
    mediaThumbnail?: string,
    timestamp: number,
    fromId: PeerId | string,
    fromRight: number,
    target?: HTMLElement | null,
    reverse?: boolean,
    prevTargets?: TargetType[],
    nextTargets?: TargetType[],
    message?: MyMessage,
    mediaTimestamp?: number,
    setupPlayer?: (video: VideoPlayer, readyPromise: Promise<any>) => void,
    onCanPlay?: () => void,
    onMoverSet?: () => void,
    onBuffering?: () => void,
    noAuthor?: boolean,
    liveStreamAccount?: ActiveAccountNumber
  }) {
    if(this.setMoverPromise) return this.setMoverPromise;

    const isLiveStream = media._ === 'inputGroupCall';
    const isDocument = media._ === 'document';
    const isVideo = isDocument && media.mime_type && ((['video', 'gif'] as MyDocument['type'][]).includes(media.type) || media.mime_type.indexOf('video/') === 0);
    let isHlsStream: boolean;

    this.log('openMedia', media, fromId, prevTargets, nextTargets, isLiveStream, isDocument, isVideo);

    this.live = isLiveStream;
    const setAuthorPromise = noAuthor ? Promise.resolve() : this.setAuthorInfo(fromId, timestamp, liveStreamAccount);
    void setAuthorPromise.catch(() => {});

    if(this.isFirstOpen) {
      this.isFirstOpen = false;
      this.listLoader.setTargets(prevTargets, nextTargets, reverse);
      (window as any).appMediaViewer = this;
    }

    const shouldLoadMore = this.listLoader.next.length < 10;

    this.buttons.prev.classList.toggle('hide', !this.listLoader.previous.length);
    this.buttons.next.classList.toggle('hide', !this.listLoader.next.length);

    // a turned video would turn its player chrome too, so the controls bar is hidden while rotated (updateVideoControlsLock), as with zoom; live streams have no still frame to straighten
    this.buttons.rotate.classList.toggle('hide', isLiveStream);

    const container = this.content.media;
    const useContainerAsTarget = !target || target === container;
    const resolvedTarget: HTMLElement = useContainerAsTarget ? container : target;

    this.target = {element: resolvedTarget} as any;
    const tempId = ++this.tempId;
    if(contextMenuController.isOpened()) contextMenuController.close();

    if(container.firstElementChild) {
      container.replaceChildren();
    }

    const changeQualityOptionsPromise = (isDocument ?
      this.loadQualityLevelsDownloadOptions(media, tempId) :
      Promise.resolve(this.removeQualityOptions())
    ).catch((error) => {
      this.log.warn('failed to load media quality options', error);
    });

    this.initialContentRect = undefined;
    if(this.rotation) {
      this.rotation = 0;
      this.updateRotationStyle();
      this.moversContainer.classList.add('no-transition');
      this.applyMoversTransform();
      void this.moversContainer.offsetLeft; // reflow to commit before the slide/open
      this.moversContainer.classList.remove('no-transition');
    }

    const wasActive = fromRight !== 0;
    if(wasActive) {
      this.moveTheMover(this.content.mover, (fromRight === 1) !== isDocumentRTL());
      this.setNewMover();
    } else {
      this.navigationItem = {
        type: 'media',
        onPop: (canAnimate) => {
          if(this.setMoverAnimationPromise) {
            return false;
          }

          if(!canAnimate && IS_MOBILE_SAFARI) {
            this.wholeDiv.remove();
          }

          this.close();
        }
      };

      appNavigationController.pushItem(this.navigationItem);

      // a control that opened the viewer hands the focus over and gets it back on close, or Enter/Space would open the viewer again
      // underneath; a text field keeps it (focusing one again would raise a phone's keyboard)
      const activeElement = Modes.a11y && getAppWindow().document.activeElement as HTMLElement;
      this.returnFocusTo = activeElement && activeElement !== activeElement.ownerDocument.body && !isTargetAnInput(activeElement) ?
        activeElement :
        undefined;

      this.toggleOverlay(true);
      this.setGlobalListeners();

      if(!this.wholeDiv.parentElement) {
        getOverlayRoot().append(this.wholeDiv);
      }
    }

    // open path: only the padding, so mediaBoxSize reads the right reserves; only after moveTheMover: the outgoing mover is pinned
    // at content.media's rect, and reserves that change between media (an album's strip) would move that rect first
    this.applyLayoutPadding();

    const mover = this.content.mover;

    const mediaBoxSize = this.mediaBoxSize;
    const mediaSize: MediaSize | undefined = isLiveStream ? new MediaSize(1080, 608) : undefined;
    const documentSize = isDocument ? getMediaViewerDocumentSize(media as MyDocument) : undefined;
    const documentPhotoSize = documentSize ? choosePhotoSize(
      media as MyDocument,
      mediaBoxSize.width,
      mediaBoxSize.height,
      false,
      true
    ) : undefined;
    let thumbPromise: Promise<any> = Promise.resolve();
    const {photoSize: size, originalSize} = setAttachmentSize(isLiveStream ? {
      boxWidth: mediaBoxSize.width,
      boxHeight: mediaBoxSize.height,
      element: container,
      size: mediaSize
    } : {
      photo: media,
      element: container,
      boxWidth: mediaBoxSize.width,
      boxHeight: mediaBoxSize.height,
      noZoom: mediaSizes.isMobile ? false : true,
      pushDocumentSize: !!(isDocument && media.w && media.h),
      photoSize: documentPhotoSize,
      size: documentSize
    });

    mover.classList.toggle('is-contain', isDocument && !isVideo);

    const isVideoWithPlayer = isLiveStream || (isVideo && (media as MyDocument).type !== 'gif');
    if(isVideoWithPlayer) {
      const currentWidth = parseFloat(container.style.width);
      if(currentWidth > 0 && currentWidth < VIDEO_MIN_WIDTH) {
        const currentHeight = parseFloat(container.style.height);
        const aspect = currentWidth / currentHeight;
        let newWidth = Math.min(VIDEO_MIN_WIDTH, mediaBoxSize.width);
        let newHeight = newWidth / aspect;
        if(newHeight > mediaBoxSize.height) {
          newHeight = mediaBoxSize.height;
          newWidth = newHeight * aspect;
        }
        container.style.width = newWidth + 'px';
        container.style.height = newHeight + 'px';
      }
    }

    // preserve the unrounded aspect ratio across repeated resize refits so calcImageInBox's integer truncation doesn't compound and crop desktop cover media
    // a photo's own size is that of the thumbnail picked for the window as it is now: a larger window has the largest one to show
    const largestPhotoSize = !isLiveStream && media._ === 'photo' ? choosePhotoSize(media, Infinity, Infinity) as PhotoSize.photoSize : undefined;
    const refitSize = largestPhotoSize?.w ? new MediaSize(largestPhotoSize.w, largestPhotoSize.h) : originalSize;
    const maxRawSide = Math.max(refitSize.width, refitSize.height);
    const minScale = Math.max(
      1,
      isVideoWithPlayer && refitSize.width > 0 ? VIDEO_MIN_WIDTH / refitSize.width : 1,
      (!isDocument || isVideo) && maxRawSide > 0 && maxRawSide < MIN_SIDE_SIZE ? MIN_SIDE_SIZE / maxRawSide : 1
    );
    this.mediaRefitSize = new MediaSize(refitSize.width * minScale, refitSize.height * minScale);
    if(useContainerAsTarget && !isLiveStream) {
      const cacheContext = await this.managers.thumbsStorage.getCacheContext(media, size?.type);
      if(this.closing) return;

      // a video's full context is the video file, no picture: an <img> of it is broken, its own thumbnails stand in
      const isPicture = !isVideo || cacheContext.type !== THUMB_TYPE_FULL;
      let img: HTMLImageElement | HTMLCanvasElement | undefined;
      if(cacheContext.downloaded && isPicture) {
        img = new Image();
        // await decode: setMoverToTarget's drawImage of a not-yet-decoded image yields a blank canvas
        thumbPromise = renderImageFromUrlPromise(img, cacheContext.url, false).catch(() => {});
      } else {
        const gotThumb = getMediaThumbIfNeeded({
          photo: media,
          cacheContext,
          useBlur: true,
          onlyStripped: isPicture
        });
        if(gotThumb) {
          thumbPromise = Promise.resolve(gotThumb.loadPromise).catch(noop);
          img = gotThumb.image;
        }
      }

      if(img) {
        img.classList.add('thumbnail');
        if(img instanceof HTMLImageElement) img.alt = '';
        container.append(img);
      }
    }

    if(isLiveStream) {
      if(mediaThumbnail) {
        const img = new Image();
        img.alt = '';
        img.classList.add('thumbnail');
        container.append(img);
        thumbPromise = renderImageFromUrlPromise(img, mediaThumbnail, false).catch(() => {});
      } else {
        const avatar = avatarNew({
          middleware: this.middlewareHelper.get(),
          peerId: fromId.toPeerId(),
          size: 'full',
          accountNumber: liveStreamAccount
        });
        avatar.node.classList.add('thumbnail-avatar');
        container.append(avatar.node);
        void Promise.resolve(avatar.readyThumbPromise).catch(() => {});
      }
    }

    const supportsStreaming: boolean = !!(isDocument && media.supportsStreaming);
    const preloader = isLiveStream ? undefined : supportsStreaming ? this.preloaderStreamable : this.preloader;

    const getCacheContext = (type = size?.type) => {
      if(isLiveStream) return {url: getRtmpStreamUrl(media, liveStreamAccount)};
      if(isHlsStream && apiManagerProxy.isServiceWorkerOnline()) return {url: getDocumentURL(media as MyDocument, {supportsHlsStreaming: true})};
      return this.managers.thumbsStorage.getCacheContext(media, type);
    };

    let setMoverPromise: Promise<void>;
    if(isVideo || isLiveStream) {
      const middleware = mover.middlewareHelper!.get();
      // потому что для safari нужно создать элемент из event'а
      const useController = isVideoWithPlayer && !isLiveStream;
      const video = createVideo({pip: (message && useController) || isLiveStream, middleware});

      if(isLiveStream) {
        video.ignoreLeak = true;
      }

      video.addEventListener('contextmenu', (event) => {
        if(isLiveStream || this.wholeDiv.classList.contains('no-forwards')) {
          cancelEvent(event);
        }
      });

      const set = () => this.setMoverToTarget(resolvedTarget, false, fromRight).then(({onAnimationEnd}) => {
        if(this.closing) return;
        onMoverSet?.();

        video.setAttribute('playsinline', 'true');

        video.autoplay = true;

        if(media._ === 'inputGroupCall') {
          video.autoplay = true;
        } else if(media.type === 'gif') {
          video.muted = true;
          video.autoplay = true;
          video.loop = true;
        } else if(media.duration !== undefined && media.duration < 60) {
          video.loop = true;
        }

        if(mediaTimestamp !== undefined) {
          setCurrentTime(video, mediaTimestamp);
        }

        // * don't remove
        mover.append(video);
        // * the more menu's actions on the shown video (Share at) wait for it
        this.updateMoreMenu();

        const canPlayThrough = new Promise((resolve) => {
          video.addEventListener('canplay', resolve, {once: true});
        });

        const setSingleMedia = () => {
          this.releaseSingleMedia = appMediaPlaybackController.setSingleMedia({
            media: video,
            message: message && getMessageWithRichMedia(message as Message.message, {
              _: 'messageMediaDocument',
              pFlags: {},
              document: media as MyDocument
            }),
            onStop: () => void this.closeWhenIdle().catch(noop)
          });
        };

        const createPlayer = async(subtitleSource?: SubtitleSource | void) => {
          if((media as MyDocument).type === 'gif') {
            return;
          }

          const readyPromise = Promise.all([canPlayThrough, onAnimationEnd]);
          if(!isLiveStream) { // should display interface for live streams instantly
            await readyPromise;
            if(this.tempId !== tempId) {
              return;
            }
          }

          const storyboard = prepareStoryboard({
            message: message as Message.message,
            middleware: this.middlewareHelper.get()
          });

          const play = !isLiveStream;
          const player = this.videoPlayer = new VideoPlayer({
            videoTimestamps: this.videoTimestamps,
            video,
            subtitleSource: isDocument && !isSilentVideo(media) ? subtitleSource || video.currentSrc : undefined,
            play,
            streamable: supportsStreaming,
            // * shown while the video's own is unknown (a stream's is Infinity till its metadata)
            duration: isDocument ? (media as MyDocument).duration : undefined,
            live: isLiveStream,
            width: mediaSize?.width,
            height: mediaSize?.height,
            onMenuToggle: (open) => {
              this.wholeDiv.classList.toggle('hide-caption', !!open);
            },
            onTimePreviewToggle: (visible) => {
              this.wholeDiv.classList.toggle('hide-caption', visible);
            },
            onPip: (pip) => {
              const otherMediaViewer = (window as any).appMediaViewer;
              if(!pip && otherMediaViewer && otherMediaViewer !== this) {
                this.releaseSingleMedia = undefined;
                this.close();
                return;
              }

              if(!pip) (window as any).appMediaViewer = this;
              const mover = this.moversContainer.lastElementChild as HTMLElement;
              mover.style.opacity = pip ? '0' : '';
              this.toggleWholeActive(!pip);
              this.toggleOverlay(!pip);
              this.toggleGlobalListeners(!pip);
              this.focusTrap?.stepAside(pip);

              if(this.navigationItem) {
                if(pip) appNavigationController.removeItem(this.navigationItem);
                else appNavigationController.pushItem(this.navigationItem);
              }

              if(useController) {
                if(pip) {
                  this.releaseSingleMedia?.(false);
                  this.releaseSingleMedia = undefined;

                  this.watchPip(video);
                } else {
                  setSingleMedia();
                }
              }
            },
            onPipClose: () => {
              this.close();
            },
            listenKeyboardEvents: 'always',
            isCovered: () => this.isCovered(),
            useGlobalVolume: 'auto',
            storyboard
          });
          // Turned while the video was still coming: the ratio could not be read then.
          if(this.rotation) this.updateRotationStyle();
          player.loadQualityLevels();

          this.wholeDiv.classList.add('has-video', 'has-video-controls');

          player.addEventListener('toggleControls', (show) => {
            this.wholeDiv.classList.toggle('has-video-controls', show);
          });

          this.addEventListener('setMoverBefore', () => {
            this.wholeDiv.classList.remove('has-video', 'has-video-controls');
            this.videoPlayer?.cleanup();
            this.videoPlayer = undefined;
          }, {once: true});

          if(this.isZooming || this.isRotated()) {
            player.lockControls(false);
          } else if(isLiveStream) {
            // locked hidden during the open animation: else the controls render inside the still-animating aspecter and jump to the viewport bottom when it resets
            player.lockControls(false);
          }

          setupPlayer?.(player, readyPromise);
        };

        let stopBuffering = () => preloader?.detach();
        if(supportsStreaming || isLiveStream) {
          let attachedCanPlay = false, buffering = false;

          stopBuffering = () => {
            buffering = false;
            preloader?.detach();
            video.parentElement?.classList.remove('is-buffering');
          };

          const _onBuffering = (noCanPlay?: boolean) => {
            if(buffering) {
              return;
            }

            buffering = true;
            onBuffering?.();
            !noCanPlay && attachCanPlay();
            preloader?.attach(mover, true);

            video.parentElement?.classList.add('is-buffering');
          };

          onAnimationEnd.then(() => {
            if(video.readyState < video.HAVE_FUTURE_DATA) {
              _onBuffering(true);
            }
          });

          const attachCanPlay = () => {
            if(attachedCanPlay) {
              return;
            }

            attachedCanPlay = true;
            video.addEventListener('canplay', () => {
              attachedCanPlay = false;
              onCanPlay?.();
              stopBuffering();

              if(!this.isZooming) {
                onAnimationEnd.then(() => {
                  if(this.tempId === tempId) {
                    this.videoPlayer?.lockControls(undefined);
                  }
                });
              }
            }, {once: true});
          };

          video.addEventListener('waiting', () => {
            if(isVideoStalled(video)) {
              _onBuffering();
            }
          });

          attachCanPlay();
        }

        const load = async() => {
          const subtitleSource = await changeQualityOptionsPromise;
          if(this.tempId !== tempId) return;
          isHlsStream = this.hasQualityOptions;

          const downloadPromise = supportsStreaming || isLiveStream ? undefined : appDownloadManager.downloadMediaURL({media});
          const promise: Promise<any> = downloadPromise ?? Promise.resolve();

          if(!supportsStreaming && downloadPromise) {
            onAnimationEnd.then(async() => {
              if(!(await getCacheContext()).url) {
                preloader?.attach(mover, true, downloadPromise);
              }
            });
          }

          Promise.all([
            promise,
            isLiveStream ? undefined : onAnimationEnd
          ]).then(async() => {
            if(this.tempId !== tempId) {
              this.log.warn('media viewer changed video');
              return;
            }

            const url = (await getCacheContext()).url;
            mover.middlewareHelper!.get().onClean(pinObjectURL(url));

            const onError = (e: ErrorEvent) => {
              // a press loads it again, and it may fail again. Without an error its source was dropped (`handleVideoLeak`), which fails too
              if(video.error && middleware()) {
                video.addEventListener('error', onError, {once: true});
              }

              if(shouldIgnoreVideoError(e) || isLiveStream) {
                return;
              }

              const error = video.error;
              isMediaNetworkError(error, url).then((isNetworkError) => {
                if(this.tempId !== tempId) return;
                toastNew({
                  langPackKey: isNetworkError ?
                    'Video.NetworkError' :
                    IS_MOBILE ? 'Video.Unsupported.Mobile' : 'Video.Unsupported.Desktop'
                });
              });

              if(error && error.code !== 4) {
                this.log.error('Error ' + error.code + '; details: ' + error.message);
              }

              // a failed video goes on counting as playing: the press that should start it again would pause it
              video.pause();
              stopBuffering();
            };

            const onMediaLoadPromise = onMediaLoad(video);
            if(!isLiveStream) {
              handleVideoLeak(video, onMediaLoadPromise).catch(onError);
            }

            video.addEventListener('error', onError, {once: true});
            middleware.onClean(() => {
              video.removeEventListener('error', onError);
            });

            renderImageFromUrl(video, url);
            this.videoPlayer?.loadQualityLevels();

            // * have to set options (especially playbackRate) after src
            // * https://github.com/videojs/video.js/issues/2516
            if(useController) {
              setSingleMedia();

              this.addEventListener('setMoverBefore', () => {
                this.releaseSingleMedia?.();
                this.releaseSingleMedia = undefined;
              }, {once: true});
            }

            this.updateMediaSource(resolvedTarget, url, 'video');

            if(isLiveStream) {
              createPlayer();
            } else onMediaLoadPromise.then(() => {
              createPlayer(subtitleSource);
            });
          });

          return promise;
        };

        this.lazyLoadQueue.unshift({load});
      });

      setMoverPromise = thumbPromise.then(set);
    } else {
      const set = () => this.setMoverToTarget(resolvedTarget, false, fromRight).then(({onAnimationEnd}) => {
        if(this.closing) return;
        // a picture whose URL is gone by the time it loads (revoked, or its cache entry evicted) draws nothing and must not replace what is shown:
        // asked once more with that entry dropped, so the worker makes a new URL
        const renderPicture = (
          image: HTMLImageElement,
          url: string,
          thumb: PhotoSize | undefined,
          onLoad: (url: string) => void,
          retried?: boolean
        ) => {
          // painted in the frame it goes in: with async decoding, replacing a lower-res photo flashed the dark backdrop while the new bitmap uploaded
          image.decoding = 'sync';
          renderImageFromUrl(image, url, () => {
            if(image.naturalWidth) {
              fastRaf(() => {
                if(this.tempId !== tempId || !mover.isConnected) {
                  return;
                }

                onLoad(url);
              });
              return;
            }

            this.log.warn('the picture loaded nothing', url, thumb?.type, retried ? 'again' : '');
            if(retried || this.tempId !== tempId) {
              return;
            }

            this.managers.thumbsStorage.deleteCacheContext(media, thumb?.type)
            .then(() => appDownloadManager.downloadMediaURL({media, thumb}))
            .then((url) => {
              if(this.tempId === tempId) {
                renderPicture(image, url, thumb, onLoad, true);
              }
            }, noop);
          }, false);
        };

        const load = async() => {
          const cancellablePromise = isDocument ? appDownloadManager.downloadMediaURL({media}) : appDownloadManager.downloadMediaURL({media, thumb: size});

          const photoSizes = !isDocument ? media.sizes.slice().filter((size) => (size as PhotoSize.photoSize).w) as PhotoSize.photoSize[] : undefined;
          photoSizes?.sort((a, b) => b.size - a.size);
          const fullPhotoSize = photoSizes?.[0];
          const cancellableFullPromise = !isDocument && fullPhotoSize !== size ? appDownloadManager.downloadMediaURL({media, thumb: fullPhotoSize}) : undefined;

          onAnimationEnd.then(async() => {
            if(!cancellablePromise.isFulfilled && !cancellablePromise.isRejected && this.tempId === tempId && !(await getCacheContext()).url) {
              this.preloader.attachPromise(cancellablePromise);
            }
          });

          // decode and swap as soon as the higher-res image is ready instead of waiting for onAnimationEnd, which caused a visible post-settle snap
          cancellablePromise.then(async() => {
            if(this.tempId !== tempId) {
              this.log.warn('media viewer changed photo');
              return;
            }

            const url = (await getCacheContext()).url;
            const haveImage = mover.querySelector(':scope > canvas, :scope > img') as HTMLElement | null;
            const image = new Image();
            image.alt = '';
            image.classList.add('thumbnail');
            const fullImage = cancellableFullPromise ? new Image() : undefined;
            if(fullImage) fullImage.alt = '';
            const swapShownImage = (next: HTMLImageElement, current?: HTMLElement | null) => {
              if(current?.isConnected) current.replaceWith(next);
              else mover.append(next);
            };

            if((haveImage as HTMLImageElement | null)?.src !== url)  {
              renderPicture(image, url, isDocument ? undefined : size, (url) => {
                if(fullImage?.isConnected) {
                  return;
                }

                onAnimationEnd.then(() => {
                  if(this.tempId === tempId) {
                    this.updateMediaSource(resolvedTarget, url, 'img');
                  }
                });

                swapShownImage(image, haveImage);
              });
            }

            if(cancellableFullPromise && fullImage) {
              cancellableFullPromise.then((url) => {
                if(this.tempId !== tempId) {
                  return;
                }

                fullImage.classList.add('thumbnail');
                renderPicture(fullImage, url, fullPhotoSize, () => {
                  swapShownImage(fullImage, image.isConnected ? image : haveImage);
                });
              }, noop);
            }
          }).catch((err) => {
            onAnimationEnd.then(() => {
              if(this.tempId !== tempId) {
                return;
              }

              this.log.error(err);
              this.preloader.attach(mover);
              this.preloader.setManual();
            });
          });

          return cancellablePromise;
        };

        this.lazyLoadQueue.unshift({load});
      });

      setMoverPromise = thumbPromise.then(set);
    }

    const result = this.setMoverPromise = setMoverPromise.catch(() => {
      this.setMoverAnimationPromise = null;
    }).finally(() => {
      this.setMoverPromise = null;
    });

    if(shouldLoadMore) {
      // A zero-delay timer can start list and worker prefetch before the mover's first frame. Wait for the opening transition to finish.
      void result.then(() => this.setMoverAnimationPromise).then(() => {
        const {listLoader} = this;
        if(this.tempId === tempId && listLoader.next.length < 10) {
          listLoader.load(true);
          // The last photo rendered in the chat need not be the newest in its history.
          if(reverse && !listLoader.next.length && listLoader instanceof SearchListLoader && listLoader.current) {
            const position = listLoader.getPosition(listLoader.current);
            if(!position || position.position < position.count) listLoader.load(false);
          }
        }
      });
    }

    return result;
  }
}

type AnyViewer = AppMediaViewerBase<any, any, any> & {
  openMedia: (options: any) => unknown,
  setSearchContext?: (context: SearchListLoader<any>['searchContext']) => void,
  fromNews?: boolean,
  onOpenChat?: ChatFeedSink['openChat']
};

/** A viewer is put together by hand and once: a hot update closes it and opens another over the same media */
function reopenOnHotUpdate(viewer: AppMediaViewerBase<any, any, any>) {
  let opened: any;
  (viewer as AnyViewer).openMedia = (options) => {
    opened = options;
    // an edited one is put on the prototype
    return Object.getPrototypeOf(viewer).openMedia.call(viewer, options);
  };

  hotHost(import.meta.hot, viewer['wholeDiv'], {rerender: async() => {
    await viewer['whenIdle']();
    if(viewer['closing']) return;
    const target = viewer.target, listLoader = viewer['listLoader'], video = viewer['videoPlayer']?.video;
    const {previous: prevTargets, next: nextTargets, reverse} = listLoader;
    const next = new (viewer.constructor as new(...args: unknown[]) => AnyViewer)(...viewer['hotArguments']?.() ?? []);
    const context = (listLoader as SearchListLoader<any>).searchContext;
    if(context) next.setSearchContext?.(context);
    next.fromNews = (viewer as AnyViewer).fromNews;
    next.onOpenChat = (viewer as AnyViewer).onOpenChat;
    const options = {
      ...opened,
      prevTargets,
      nextTargets,
      reverse,
      fromRight: 0,
      mediaTimestamp: video?.currentTime,
      target: target?.element,
      element: target?.element
    };
    viewer.close().catch(noop);
    viewer['wholeDiv'].remove();
    // the one that opens takes the focus from what this one was opened with, and gives it back there
    viewer['returnFocusTo']?.focus({preventScroll: true});
    return next.openMedia(options);
  }});
}

if(import.meta.hot) hotHostsBy(import.meta.hot, '.' + MEDIA_VIEWER_CLASSNAME + '-whole', AppMediaViewerBase, {own: true});
