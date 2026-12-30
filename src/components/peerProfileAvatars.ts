import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import findAndSplice from '@helpers/array/findAndSplice';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent, isMousePressTakenAsClick, simulateClickEvent} from '@helpers/dom/clickEvent';
import filterChatPhotosMessages from '@helpers/filterChatPhotosMessages';
import getChatPhotosCount from '@helpers/getChatPhotosCount';
import ListenerSetter from '@helpers/listenerSetter';
import ListLoader from '@helpers/listLoader';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {makeMediaSize} from '@helpers/mediaSize';
import {fastRaf} from '@helpers/schedulers';
import {Message, ChatFull, MessageAction, Photo, User, ChatPhoto, UserFull} from '@layer';
import {ReadingManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import {avatarNew, wrapPhotoToAvatar} from '@components/avatarNew';
import Scrollable from '@components/scrollable';
import SwipeHandler from '@components/swipeHandler';
import openAvatarViewer from '@components/mediaViewer/openAvatarViewer';
import Icon from '@components/icon';
import apiManagerProxy from '@lib/apiManagerProxy';
import {createEffect, createMemo, createRoot, on} from 'solid-js';
import {usePeerProfileAppearance} from '@hooks/useProfileColors';
import {getHexColorFromTelegramColor} from '@helpers/color';
import wrapEmojiPattern from '@components/wrappers/emojiPattern';
import {useCollapsable} from '@hooks/useCollapsable';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import customProperties from '@helpers/dom/customProperties';
import findUpClassName from '@helpers/dom/findUpClassName';
import {getOverlayRoot} from '@helpers/appWindow';
import {changeTitleEmojiColor} from '@components/peerTitle';
import ProgressivePreloader from '@components/preloader';
import {avatarUploads} from '@stores/avatarUpload';
import Button from '@components/button';
import Modes from '@config/modes';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import setStyleProperty from '@helpers/dom/setStyleProperty';
import onCanvasRestored from '@helpers/canvas/onCanvasRestored';

const LOAD_NEAREST = 3;
export const SHOW_NO_AVATAR = true;

const getPhotoFromAvatarMessage = (message: Message.messageService) => {
  return (message.action as MessageAction.messageActionChannelEditPhoto).photo as Photo.photo;
};

export default class PeerProfileAvatars {
  private static BASE_CLASS = 'profile-avatars';
  private static SCALE = 1;
  private static TRANSLATE_TEMPLATE = 'translate({x}, 0)';
  public container: HTMLElement;
  private avatars: HTMLElement;
  private gradient: HTMLElement;
  private gradientTop: HTMLElement;
  public info: HTMLElement;
  private arrowPrevious: HTMLElement;
  private arrowNext: HTMLElement;
  private tabs: HTMLDivElement;
  private listLoader: ListLoader<Photo.photo['id'] | Message.messageService, Photo.photo['id'] | Message.messageService>;
  private peerId: PeerId;
  private threadId?: number;
  private intersectionObserver: IntersectionObserver;
  private loadCallbacks: Map<Element, () => void>;
  private listenerSetter: ListenerSetter;
  private swipeHandler: SwipeHandler;
  private middlewareHelper: MiddlewareHelper;
  private hasBackgroundColor: boolean;
  private emojiPatternCanvas?: HTMLCanvasElement;
  private unfold?: (e?: MouseEvent) => void;
  private fakeAvatar: ReturnType<typeof avatarNew>;
  private hasNoPhoto: boolean;
  private videoProgressRAF: number;
  private fold: () => void;
  private uploadInProgress: boolean;
  private uploadPreloader?: ProgressivePreloader;
  private photosByElement = new WeakMap<HTMLElement, Photo.photo>();
  private fallbackPhotoId?: Photo.photo['id'];
  private fallbackAppended: boolean;
  public onNeedWhiteChanged: (needWhite: boolean) => void;

  constructor(
    private scrollable: Scrollable,
    private managers: ReadingManagers,
    private setCollapsedOn: HTMLElement
  ) {
    this.container = document.createElement('div');
    this.container.classList.add(PeerProfileAvatars.BASE_CLASS + '-container');

    this.avatars = document.createElement('div');
    this.avatars.classList.add(PeerProfileAvatars.BASE_CLASS + '-avatars');

    this.gradient = document.createElement('div');
    this.gradient.classList.add(PeerProfileAvatars.BASE_CLASS + '-gradient');

    this.gradientTop = this.gradient.cloneNode() as HTMLElement;
    this.gradientTop.classList.add(PeerProfileAvatars.BASE_CLASS + '-gradient-top');

    this.info = document.createElement('div');
    this.info.classList.add(PeerProfileAvatars.BASE_CLASS + '-info');

    this.tabs = document.createElement('div');
    this.tabs.classList.add(PeerProfileAvatars.BASE_CLASS + '-tabs');

    this.arrowPrevious = Button('', {noRipple: true, ariaLabel: 'KeyboardShortcuts.Action.PreviousMedia', asDiv: !Modes.a11y});
    this.arrowPrevious.classList.add(PeerProfileAvatars.BASE_CLASS + '-arrow');
    this.arrowPrevious.append(Icon('avatarprevious', PeerProfileAvatars.BASE_CLASS + '-arrow-icon'));

    this.middlewareHelper = getMiddleware();

    this.arrowNext = Button('', {noRipple: true, ariaLabel: 'KeyboardShortcuts.Action.NextMedia', asDiv: !Modes.a11y});
    this.arrowNext.classList.add(PeerProfileAvatars.BASE_CLASS + '-arrow', PeerProfileAvatars.BASE_CLASS + '-arrow-next');
    this.arrowNext.append(Icon('avatarnext', PeerProfileAvatars.BASE_CLASS + '-arrow-icon'));

    this.container.append(this.avatars, this.gradient, this.gradientTop, this.tabs, this.arrowPrevious, this.arrowNext, this.info);

    this.loadCallbacks = new Map();
    this.listenerSetter = new ListenerSetter();

    // an avatar video fires 'play' when it (re)starts (the right sidebar reopened, scrolled back into view), which doesn't bubble: captured on the container to wake the progress
    // loop, which self-suspends while the active video is paused. Only avatar videos: other <video>s in the container (pinned gifts, story previews) must not wake it
    this.listenerSetter.add(this.container)('play', (e) => {
      if((e.target as HTMLElement)?.classList?.contains('avatar-video') && !this.videoProgressRAF) {
        this.startVideoProgressLoop();
      }
    }, {capture: true});

    const checkScrollTop = () => {
      if(this.scrollable.scrollPosition !== 0) {
        this.scrollable.scrollIntoViewNew({
          element: this.scrollable.firstElementChild as HTMLElement,
          position: 'start'
        });
        return false;
      }

      return true;
    };

    const SWITCH_ZONE = 1 / 3;
    let cancel = false;
    let freeze = false;
    // the info overlay is pointer-events: none, so an event reaches one of its descendants only when that descendant opted back in (an interactive control that owns the click):
    // the header must not also fold/unfold or run checkScrollTop. Deriving that beats listing classes: the list and the CSS opt-ins drifted apart twice
    attachClickEvent(this.container, async(_e) => {
      const {target} = _e;
      if(target !== this.info && this.info.contains(target as Node)) {
        return;
      }

      if(freeze) {
        cancelEvent(_e);
        return;
      }

      if(cancel) {
        cancel = false;
        return;
      }

      if(this.uploadInProgress) {
        return;
      }

      if(!checkScrollTop()) {
        return;
      }

      if(this.hasNoPhoto) {
        return;
      }

      if(this.isCollapsed() && this.unfold) {
        if(findUpClassName(_e.target, 'avatar') && this.container.classList.contains('has-stories')) {
          cancel = true;
          simulateClickEvent(this.fakeAvatar.node);
          return;
        }

        this.unfold(_e);
        return;
      }

      const rect = this.container.getBoundingClientRect();

      const e = _e;
      const rtl = isDocumentRTL();
      const arrow = (e.target as HTMLElement).closest('.' + PeerProfileAvatars.BASE_CLASS + '-arrow');
      const x = arrow ?
        ((arrow === this.arrowNext) !== rtl ? rect.right : rect.left) : e.pageX;

      const clickX = x - rect.left;
      if((!this.listLoader.previous.length && !this.listLoader.next.length) ||
        (clickX > (rect.width * SWITCH_ZONE) && clickX < (rect.width - rect.width * SWITCH_ZONE))) {
        const peerId = this.peerId;

        const prevLength = this.listLoader.previous.length;
        const prevTargets = this.listLoader.previous.map((item, idx) => ({
          element: this.avatars.children[idx] as HTMLElement,
          item
        }));
        // the viewer's own loader owns the public (fallback) photo and keeps it last: passing it through here would re-anchor it (duplicates) or leave it not last
        const nextTargets = this.listLoader.next.map((item, idx) => ({
          element: this.avatars.children[prevLength + 1 + idx] as HTMLElement,
          item
        })).filter((target) => target.item !== this.fallbackPhotoId);

        const target = this.avatars.children[prevLength] as HTMLElement;
        const currentItem = this.listLoader.current;
        const currentPhoto = typeof(currentItem) === 'object' ?
          getPhotoFromAvatarMessage(currentItem) :
          this.photosByElement.get(target);
        freeze = true;
        openAvatarViewer(
          target,
          peerId,
          () => peerId === this.peerId,
          currentItem,
          prevTargets,
          nextTargets,
          currentPhoto,
          this.fallbackPhotoId,
          this.listLoader.count
        );
        freeze = false;
      } else {
        const centerX = rect.right - (rect.width / 2);
        const toNext = (x > centerX) !== rtl;

        let distance: number;
        if(this.listLoader.index === 0 && !toNext) distance = this.listLoader.count - 1;
        else if(this.listLoader.index === (this.listLoader.count - 1) && toNext) distance = -(this.listLoader.count - 1);
        else distance = toNext ? 1 : -1;

        this.goWithoutTransition(distance);
      }
    }, {listenerSetter: this.listenerSetter});

    const cancelNextClick = () => {
      cancel = true;
      getOverlayRoot().addEventListener(IS_TOUCH_SUPPORTED ? 'touchend' : 'click', (e) => {
        cancel = false;
      }, {once: true});
    };

    // `x` and `lastDiffX` run along the line: a positive `lastDiffX` goes on to the next photo, and `reflect` turns them into the physical offset
    let width = 0, x = 0, lastDiffX = 0, minX = 0, reflect = 1;
    const swipeHandler = this.swipeHandler = new SwipeHandler({
      element: this.avatars,
      onSwipe: (xDiff, yDiff) => {
        xDiff *= -reflect;
        yDiff *= -1;

        lastDiffX = xDiff;
        let lastX = x + xDiff * -PeerProfileAvatars.SCALE;
        if(lastX > 0) lastX = 0;
        else if(lastX < minX) lastX = minX;

        this.avatars.style.transform = PeerProfileAvatars.TRANSLATE_TEMPLATE.replace('{x}', lastX * reflect + 'px');
        return false;
      },
      verifyTouchTarget: (e) => {
        // * it turns the photo
        if(isMousePressTakenAsClick(e)) return false;

        if(!checkScrollTop()) {
          cancelNextClick();
          cancelEvent(e as any as Event);
          return false;
        } else if(this.isCollapsed()) {
          return false;
        } else if(this.container.classList.contains('is-single') || freeze) {
          return false;
        }

        return true;
      },
      onFirstSwipe: () => {
        const rect = this.avatars.getBoundingClientRect();
        width = rect.width;
        minX = -width * (this.tabs.childElementCount - 1);
        reflect = isDocumentRTL() ? -1 : 1;

        x = (rect.left - this.container.getBoundingClientRect().left) * reflect;

        this.avatars.style.transform = PeerProfileAvatars.TRANSLATE_TEMPLATE.replace('{x}', x * reflect + 'px');

        this.container.classList.add('is-swiping');
        this.avatars.classList.add('no-transition');
        void this.avatars.offsetLeft;
      },
      onReset: () => {
        const addIndex = Math.ceil(Math.abs(lastDiffX) / (width / PeerProfileAvatars.SCALE)) * (lastDiffX >= 0 ? 1 : -1);
        cancelNextClick();

        this.avatars.classList.remove('no-transition');
        fastRaf(() => {
          this.listLoader.go(addIndex);
          this.container.classList.remove('is-swiping');
        });
      }
    });

    this.intersectionObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if(!entry.isIntersecting) {
          return;
        }

        this.loadNearestToTarget(entry.target);
      });
    });

    this.setCollapsed(true);

    const o = scrollable.onAdditionalScroll;
    scrollable.onAdditionalScroll = () => {
      o?.();
      fastRaf(this.updateHeaderFilled);
    };

    this.middlewareHelper.onDestroy(() => {
      scrollable.onAdditionalScroll = o;
    });

    createRoot((dispose) => {
      this.middlewareHelper.onDestroy(() => {
        dispose();
        this.unfold = undefined;
      });

      const {folded, unfold, fold} = useCollapsable({
        container: () => this.container,
        listenWheelOn: this.setCollapsedOn,
        scrollable: () => scrollable.container,
        disableHoverWhenFolded: false,
        shouldIgnore: () => this.uploadInProgress
      });

      this.unfold = unfold;
      this.fold = fold;

      createEffect(() => {
        if(this.hasNoPhoto && !folded()) {
          fold();
          return;
        }

        this.setCollapsed(folded());
      });
    });
  }

  public goWithoutTransition(distance: number) {
    this.avatars.classList.add('no-transition');
    void this.avatars.offsetLeft;

    this.listLoader.go(distance);

    fastRaf(() => {
      this.avatars.classList.remove('no-transition');
    });
  }

  public async setPeer(peerId: PeerId, threadId?: number) {
    const managers = bindManagersToSession(this.managers);
    this.peerId = peerId;
    this.threadId = threadId;
    this.middlewareHelper.clean();

    const photo = threadId ? undefined : await managers.appPeersManager.getPeerPhoto(peerId);
    if(!photo && !SHOW_NO_AVATAR) {
      return;
    }

    this.hasNoPhoto = !photo;

    await this.applyAppearance();

    if(threadId) {
      this.container.classList.add('is-topic');
      await this.processItem(undefined);
      return;
    }

    if(this.fakeAvatar) {
      this.fakeAvatar.node.remove();
    }
    this.fakeAvatar = avatarNew({
      peerId,
      isBig: true,
      middleware: this.middlewareHelper.get(),
      size: 120,
      withStories: true,
      onStoriesStatus: (has) => {
        this.container.classList.toggle('has-stories', has);
      },
      storyColors: {
        read: 'rgba(255, 255, 255, .3)'
      }
    });
    this.fakeAvatar.node.classList.add('profile-avatars-avatar-fake');
    await this.fakeAvatar.readyThumbPromise;
    this.avatars.before(this.fakeAvatar.node);

    this.fallbackPhotoId = undefined;
    this.fallbackAppended = false;
    if(peerId === rootScope.myId && peerId.isUser() && !this.hasNoPhoto) {
      const userFull = await managers.appProfileManager.getProfile(peerId.toUserId());
      const fallback = (userFull as UserFull.userFull)?.fallback_photo as Photo.photo;
      if(fallback?._ === 'photo') this.fallbackPhotoId = fallback.id;
    }

    // where the next page starts: the oldest message the server gave, not the oldest shown (the current photo is taken out of the first page and would be given again)
    let chatPhotosOffsetId: number | undefined;
    const listLoader: PeerProfileAvatars['listLoader'] = this.listLoader = new ListLoader<Photo.photo['id'] | Message.messageService, Photo.photo['id'] | Message.messageService>({
      loadCount: 50,
      loadMore: (anchor, older, loadCount) => {
        if(!older) return Promise.resolve({count: 0, items: []});

        if(peerId.isUser()) {
          const maxId: Photo.photo['id'] = anchor as any;
          return managers.appPhotosManager.getUserPhotos(peerId, maxId, loadCount).then((value) => {
            const items = value.photos.slice();
            // For photos.photos the manager counts the returned IDs after removing the current photo.
            let count = Math.max(value.count, items.length + (anchor ? 1 : 0));
            if(this.fallbackPhotoId) {
              count += 1;
              if(!this.fallbackAppended && value.photos.length < loadCount) {
                items.push(this.fallbackPhotoId);
                this.fallbackAppended = true;
              }
            }

            return {count, items};
          });
        } else {
          const promises: [Promise<ChatFull> | ChatFull, ReturnType<AppMessagesManager['getHistory']>] = [] as any;
          if(!listLoader.current) {
            promises.push(managers.appProfileManager.getChatFull(peerId.toChatId()));
          }

          promises.push(managers.appMessagesManager.getHistory({
            peerId,
            offsetId: chatPhotosOffsetId ?? (anchor as Message.messageService)?.mid ?? Number.MAX_SAFE_INTEGER,
            inputFilter: {
              _: 'inputMessagesFilterChatPhotos'
            },
            // the current photo is taken out of the first page below: one more, or that page falls short of loadCount and the loader takes it for the last
            limit: listLoader.current ? loadCount : loadCount + 1,
            backLimit: 0
          }));

          return Promise.all(promises).then(async(result) => {
            const value = result.pop() as typeof result[1];

            const {history} = value;
            let messages = value.messages;
            if(!messages) {
              messages = [];
              for(const mid of history) {
                const message = apiManagerProxy.getMessageByPeer(peerId, mid);
                if(message) messages.push(message);
                else if(value.count != null) --value.count;
              }
              value.messages = messages;
            }

            const oldestMid = history?.length ? history[history.length - 1] : messages[messages.length - 1]?.mid;
            if(oldestMid !== undefined) chatPhotosOffsetId = oldestMid;

            filterChatPhotosMessages(value);

            let count = value.count;
            if(!listLoader.current) {
              const chatFull = result[0];
              const chatPhoto = chatFull?.chat_photo;
              const message = chatPhoto ? findAndSplice(messages, (message) => {
                return ((message as Message.messageService).action as MessageAction.messageActionChannelEditPhoto).photo?.id === chatPhoto.id;
              }) as Message.messageService | undefined : undefined;

              const current = listLoader.current = message || (chatPhoto && await managers.appMessagesManager.generateFakeAvatarMessage(this.peerId, chatPhoto));
              count = getChatPhotosCount(value.count, messages.length, !message && !!current);
            }

            return {
              count,
              items: messages
            };
          });
        }
      },
      processItem: this.processItem,
      onJump: (item, older) => {
        const id = this.listLoader.index;
        const x = 100 * PeerProfileAvatars.SCALE * id;
        this.avatars.style.transform = PeerProfileAvatars.TRANSLATE_TEMPLATE.replace('{x}', `calc(-${x}% * var(--reflect))`);

        [this.tabs, this.avatars].forEach((container) => {
          const activeTab = container.querySelector('.active');
          if(activeTab) activeTab.classList.remove('active');

          const tab = container.children[id] as HTMLElement;
          tab.classList.add('active');
        });

        this.loadNearestToTarget(this.avatars.children[id]);

        // A video already playing when its photo becomes active emits no new play event to wake the progress loop.
        if(!this.videoProgressRAF) this.startVideoProgressLoop();
      }
    });

    if(photo?._ === 'userProfilePhoto') {
      listLoader.current = photo.photo_id;
    }

    await this.processItem(listLoader.current);

    listLoader.load(true);

    if((photo as ChatPhoto.chatPhoto)?.pFlags?.has_video) {
      this.startVideoProgressLoop();
    }
    this.watchAvatarUpload();
  }

  private watchAvatarUpload() {
    const middleware = this.middlewareHelper.get();
    createRoot((dispose) => {
      middleware.onDestroy(() => {
        dispose();
        this.hideUploadProgress();
      });

      const entry = createMemo(() => avatarUploads().get(this.peerId));
      createEffect(on(entry, (entry) => {
        // * another upload may take the place of the one shown
        this.hideUploadProgress();
        if(entry) this.showUploadProgress(entry.promise);
      }));
    });
  }

  private showUploadProgress(promise: CancellablePromise<any>) {
    if(this.uploadInProgress) return;
    this.uploadInProgress = true;
    this.container.classList.add('is-avatar-uploading');

    this.fold?.();

    if(!this.uploadPreloader) {
      this.uploadPreloader = new ProgressivePreloader({
        isUpload: true,
        cancelable: true,
        tryAgainOnFail: false
      });
    }

    const target = this.fakeAvatar?.node || this.container;
    this.uploadPreloader.attach(target, true, promise);
  }

  private hideUploadProgress() {
    if(!this.uploadInProgress) return;
    this.uploadInProgress = false;
    this.container.classList.remove('is-avatar-uploading');
    this.uploadPreloader?.detach();
    this.uploadPreloader = undefined;
  }

  private startVideoProgressLoop() {
    cancelAnimationFrame(this.videoProgressRAF);
    // tied to this setPeer's middleware: invalid on the next setPeer or on cleanup(), so a previous profile's loop cannot leak (an isConnected check is not robust to transient DOM detachment)
    const middleware = this.middlewareHelper.get();
    const tick = () => {
      if(!middleware()) {
        this.videoProgressRAF = 0;
        return;
      }
      // Suspend the loop the moment the active video stops advancing (paused
      // because the right bar is closed / scrolled off / idle / lite-mode) —
      // there's nothing to animate, so don't keep churning rAF every frame. The
      // captured 'play' listener restarts it when the video resumes.
      if(!this.updateActiveTabProgress()) {
        this.videoProgressRAF = 0;
        return;
      }
      this.videoProgressRAF = requestAnimationFrame(tick);
    };
    this.videoProgressRAF = requestAnimationFrame(tick);
  }

  private updateActiveTabProgress() {
    const activeIndex = this.listLoader?.index ?? 0;
    const tabs = this.tabs.children;
    const avatars = this.avatars.children;
    let activePlaying = false;
    for(let i = 0; i < tabs.length; ++i) {
      const tab = tabs[i] as HTMLElement;
      const avatar = avatars[i] as HTMLElement;
      let video = avatar?.querySelector('video.avatar-video') as HTMLVideoElement;
      if(!video && i === 0) {
        video = this.fakeAvatar?.node.querySelector('video.avatar-video') as HTMLVideoElement;
      }
      const isPlaying = tab.classList.contains('is-playing');
      if(i === activeIndex && video && video.duration && !video.paused) {
        activePlaying = true;
        if(!isPlaying) tab.classList.add('is-playing');
        const value = Math.min(100, (video.currentTime / video.duration) * 100).toFixed(1) + '%';
        setStyleProperty(tab.style, '--progress', value);
      } else if(isPlaying) {
        tab.classList.remove('is-playing');
        tab.style.removeProperty('--progress');
      }
    }

    return activePlaying;
  }

  private _applyAppearance() {
    const middleware = this.middlewareHelper.get();
    const renderBackgroundEmoji = (docId: DocId | undefined, hasBgColor: boolean) => {
      this.emojiPatternCanvas?.remove();
      this.emojiPatternCanvas = undefined;

      if(!docId) {
        return;
      }

      const CANVAS_WIDTH = 393;
      const CANVAS_HEIGHT = 258;

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if(!ctx) {
        return;
      }

      this.emojiPatternCanvas = canvas;
      canvas.classList.add('profile-avatars-pattern');

      const dpr = window.devicePixelRatio;
      canvas.width = CANVAS_WIDTH * dpr;
      canvas.height = CANVAS_HEIGHT * dpr;
      canvas.style.width = `${CANVAS_WIDTH}px`;
      canvas.style.height = `${CANVAS_HEIGHT}px`;

      const drawHalo = () => {
        const centerX = canvas.width / 2;
        const centerY = canvas.height / 2;

        const radius = 140 * dpr;

        const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, radius);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 0.18)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');

        ctx.fillStyle = gradient;

        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, 2 * Math.PI);
        ctx.fill();
      };

      if(!hasBgColor) {
        canvas.style.mixBlendMode = 'unset';
      }

      let pattern: HTMLCanvasElement | undefined;
      const draw = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        if(hasBgColor) drawHalo();
        if(pattern) ctx.drawImage(pattern, 0, 0);
      };

      draw();
      let stopRestoring = onCanvasRestored([canvas], draw);

      const deferred = deferredPromise<void>();
      const MIN_SIZE = 18;
      const MIDDLE_SIZE = 20;
      const MAX_SIZE = 24;
      const MIN_OPACITY = .16;
      const MIDDLE_OPACITY = .2;
      const promise = wrapEmojiPattern({
        docId,
        canvasWidth: CANVAS_WIDTH,
        canvasHeight: CANVAS_HEIGHT,
        emojiSize: 24,
        middleware,
        positions: [
          [307, 155, MIN_SIZE, MIN_OPACITY],
          [68, 155, MIN_SIZE, MIN_OPACITY],
          [317, 95, MIN_SIZE, MIN_OPACITY],
          [58, 95, MIN_SIZE, MIN_OPACITY],
          [292, 52, MIN_SIZE, MIN_OPACITY],
          [83, 52, MIN_SIZE, MIN_OPACITY],
          [213, 195, MIN_SIZE, MIDDLE_OPACITY],
          [162, 195, MIN_SIZE, MIDDLE_OPACITY],
          [273, 204, MIN_SIZE, MIN_OPACITY],
          [102, 204, MIN_SIZE, MIN_OPACITY],
          [253, 163, MIDDLE_SIZE, MIDDLE_OPACITY],
          [120, 163, MIDDLE_SIZE, MIDDLE_OPACITY],
          [258, 75, MIN_SIZE, MIDDLE_OPACITY],
          [117, 75, MIN_SIZE, MIDDLE_OPACITY],
          [269, 113, MAX_SIZE, MIDDLE_OPACITY],
          [100, 113, MAX_SIZE, MIDDLE_OPACITY],
          [230, 44, MIDDLE_SIZE, MIDDLE_OPACITY],
          [143, 44, MIDDLE_SIZE, MIDDLE_OPACITY],
          [187.5, 34, MIN_SIZE, MIDDLE_OPACITY]
        ],
        color: customProperties.getProperty('primary-text-color'),
        onCacheStatus: (cached) => {
          if(cached) {
            promise.then(deferred.resolve.bind(deferred));
          } else {
            deferred.resolve();
          }
        }
      }).then((_canvas) => {
        if(!middleware() || !_canvas) return;

        pattern = _canvas;
        stopRestoring();
        stopRestoring = onCanvasRestored([canvas, pattern], draw);
        draw();
      });

      this.container.prepend(canvas);

      return deferred;
    };

    const setBackgroundColors = (bgColors: number[] | undefined, radial?: boolean) => {
      let backgroundStr = '';
      if(bgColors) {
        const colors = bgColors.map((color) => getHexColorFromTelegramColor(color));
        if(colors.length === 1) {
          backgroundStr = colors[0];
        } else if(radial) {
          backgroundStr = `radial-gradient(farthest-side at 50% var(--profile-avatar-center-y), ${colors.join(', ')})`;
        } else {
          backgroundStr = `linear-gradient(180deg, ${colors.join(', ')})`;
        }
      }
      this.container.style.background = backgroundStr;
      this.hasBackgroundColor = !!backgroundStr;
    };

    const peerProfileAppearance = usePeerProfileAppearance(this.peerId);
    const deferred = deferredPromise<void>();
    createEffect(() => {
      const {bgColors, backgroundEmojiId, radial} = peerProfileAppearance()

      setBackgroundColors(bgColors, radial);
      this.setCollapsed(this.isCollapsed());

      const renderEmoji = () => {
        const promise = renderBackgroundEmoji(backgroundEmojiId, !!bgColors);
        if(promise) promise.then(deferred.resolve.bind(deferred));
        else deferred.resolve();
      };

      renderEmoji();
      // * not useIsNightTheme: day and light differ too, and in an effect it follows the setting, which changes before
      // * the colors do
      subscribeOn(rootScope)('theme_changed', renderEmoji);
    });

    return deferred;
  }

  private applyAppearance() {
    const middleware = this.middlewareHelper.get();
    return createRoot((dispose) => {
      middleware.onDestroy(dispose);
      return this._applyAppearance();
    });
  }

  public addTab() {
    const tab = document.createElement('div');
    tab.classList.add(PeerProfileAvatars.BASE_CLASS + '-tab');
    this.tabs.append(tab);

    if(this.tabs.childElementCount === 1) {
      tab.classList.add('active');
    }

    this.container.classList.toggle('is-single', this.tabs.childElementCount <= 1);
  }

  public processItem = async(photoId?: Photo.photo['id'] | Message.messageService) => {
    const middleware = this.middlewareHelper.get();
    const avatar = document.createElement('div');
    avatar.classList.add(PeerProfileAvatars.BASE_CLASS + '-avatar', 'media-container', 'hide');

    const isFirst = this.avatars.childElementCount === 0;
    this.avatars.append(avatar);

    let photo: Photo.photo | undefined;
    if(photoId) {
      photo = typeof(photoId) !== 'object' ?
        await this.managers.appPhotosManager.getPhoto(photoId) :
        getPhotoFromAvatarMessage(photoId);
    }
    if(photo) {
      this.photosByElement.set(avatar, photo);
    }

    const isTopic = !!this.threadId;
    const loadCallback = async() => {
      const avatarElem = avatarNew({
        middleware,
        size: isTopic ? 120 : 'full',
        isDialog: false,
        isBig: true,
        // the cached small thumb first, then the big without a fade-in: photo_big is cached nowhere on first open, so a fade-in shows the avatar's colour gradient through (the "blink")
        noFadeIn: true,
        ...(isTopic && {
          wrapOptions: {
            customEmojiSize: makeMediaSize(120, 120),
            middleware
          }
        })
      });

      if(isFirst) {
        avatarElem.node.classList.add('profile-avatars-avatar-first');
      }

      // the first carousel item IS the peer's current avatar, already cached by the chat list (inputPeerPhotoFileLocation): rendered via the cached-avatar path so it shows at once
      // instead of flashing the colour placeholder while the full photo downloads
      if(photo && !isFirst) {
        const boxSize = 420;
        const photoSize = choosePhotoSize(photo, boxSize, boxSize, false);
        await wrapPhotoToAvatar(avatarElem, photo, boxSize, photoSize);
      } else {
        avatarElem.render({
          peerId: this.peerId,
          threadId: this.threadId
        });

        await avatarElem.readyThumbPromise;
      }

      avatar.append(avatarElem.node);
      avatar.classList.remove('hide');
    };

    if(this.avatars.childElementCount <= LOAD_NEAREST) {
      await loadCallback();
    } else {
      this.intersectionObserver.observe(avatar);
      this.loadCallbacks.set(avatar, loadCallback);
    }

    this.addTab();

    if(this.tabs.childElementCount === 1) {
      avatar.classList.add('active');
    }

    return photoId;
  };

  private loadNearestToTarget(target: Element) {
    if(!target?.parentElement) {
      return;
    }

    const children = Array.from(target.parentElement.children);
    const idx = children.indexOf(target);
    const slice = children.slice(Math.max(0, idx - LOAD_NEAREST), Math.min(children.length, idx + LOAD_NEAREST));

    slice.forEach((target) => {
      const callback = this.loadCallbacks.get(target);
      if(callback) {
        callback();
        this.loadCallbacks.delete(target);
        this.intersectionObserver.unobserve(target);
      }
    });
  }

  private setCollapsed(collapsed: boolean) {
    if(!this.isCollapsed() && collapsed && this.listLoader?.index) {
      this.goWithoutTransition(-this.listLoader.index);
    }

    this.setCollapsedOn.classList.toggle('is-collapsed', collapsed);
    const needWhite = this.hasBackgroundColor || !collapsed;
    if(this.setCollapsedOn.classList.contains('need-white') !== needWhite) {
      this.setCollapsedOn.classList.toggle('need-white', needWhite);
      this.onNeedWhiteChanged?.(needWhite);
      changeTitleEmojiColor(this.info, needWhite ? 'white' : 'primary-color');
    }
    this.updateHeaderFilled();
  }

  private isCollapsed() {
    return this.setCollapsedOn.classList.contains('is-collapsed');
  }

  updateHeaderFilled = () => {
    this.setCollapsedOn.classList.toggle(
      'header-filled',
      (!this.hasBackgroundColor && this.isCollapsed() && this.scrollable.scrollPosition >= 5) ||
        this.scrollable.scrollPosition >= 200
    );
  }

  public cleanup() {
    cancelAnimationFrame(this.videoProgressRAF);
    this.listenerSetter.removeAll();
    this.swipeHandler.removeListeners();
    this.intersectionObserver?.disconnect();
    this.middlewareHelper.destroy();
  }
}
