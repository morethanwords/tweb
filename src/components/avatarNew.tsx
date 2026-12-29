import type LazyLoadQueue from '@components/lazyLoadQueue';
import type {PeerPhotoSize} from '@appManagers/appAvatarsManager';
import type {StoriesSegment, StoriesSegments as StoriesSegmentsType} from '@appManagers/appStoriesManager';
import {getMiddleware, type Middleware} from '@helpers/middleware';
import deferredPromise from '@helpers/cancellablePromise';
import {
  createSignal,
  createEffect,
  createMemo,
  onCleanup,
  JSX,
  createRoot,
  Show,
  Accessor,
  on,
  createComputed
} from 'solid-js';
import rootScope from '@lib/rootScope';
import {NULL_PEER_ID, REPLIES_PEER_ID, HIDDEN_PEER_ID} from '@appManagers/constants';
import {Chat, ChatPhoto, PhotoSize, User, UserProfilePhoto} from '@layer';
import {getPeerAvatarColorById, getPeerAvatarColorByPeer} from '@appManagers/utils/peers/getPeerColorById';
import getPeerPhoto from '@appManagers/utils/peers/getPeerPhoto';
import wrapAbbreviation from '@lib/richTextProcessor/wrapAbbreviation';
import getPeerInitials from '@components/wrappers/getPeerInitials';
import liteMode from '@helpers/liteMode';
import renderImageFromUrl, {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import getPreviewURLFromBytes from '@helpers/bytes/getPreviewURLFromBytes';
import classNames from '@helpers/string/classNames';
import {wrapTopicIcon} from '@components/wrappers/messageActionTextNewUnsafe';
import {Modify} from '@types';
import documentFragmentToNodes from '@helpers/dom/documentFragmentToNodes';
import DashedCircle, {DashedCircleSection} from '@helpers/canvas/dashedCircle';
import findUpClassName from '@helpers/dom/findUpClassName';
import {AckedResult} from '@lib/superMessagePort';
import apiManagerProxy from '@lib/apiManagerProxy';
import callbackify from '@helpers/callbackify';
import Icon from '@components/icon';
import wrapPhoto from '@components/wrappers/photo';
import customProperties from '@helpers/dom/customProperties';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import currencyStarIcon from '@components/currencyStarIcon';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {getAccountManagers, getOtherAccountManagers} from '@lib/getProxiedManagers';
import {appState} from '@stores/appState';
import {createAutoDeleteIcon} from '@components/autoDeleteIcon';
import {resolveElements} from '@solid-primitives/refs';
import toArray from '@helpers/array/toArray';
import computeLockColor from '@helpers/computeLockColor';
import createAvatarVideo from '@components/createAvatarVideo';
import canPollPeerStories from '@appManagers/utils/stories/canPollPeerStories';
import {unwatchPeerStories, watchPeerStories} from '@components/stories/peerStoriesPolling';
import {MOUNT_CLASS_TO} from '@config/debug';
import WeakRefSet from '@helpers/weakRefSet';
import {hotListen} from '@helpers/hotModule';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import drawMediaCrop from '@helpers/canvas/drawMediaCrop';

const FADE_IN_DURATION = 200;
const TEST_SWAPPING = 0;

// * Only what the registry actually calls: naming the full `ReturnType<typeof AvatarNew>` here
// * makes AvatarNew's own return-type inference circular, since it registers itself below.
type TrackedAvatar = {render: (...args: any[]) => any, updateStoriesSegments: (...args: any[]) => any};

// * The registry must not own what it tracks: the ELEMENT owns the avatar (avatarByElement), the map points at it weakly - strong refs kept whole detached subtrees alive for the tab's lifetime. `believeMe` is the same kind and shares the type and the finalizer
type AvatarRegistry = Map<string, WeakRefSet<TrackedAvatar>>;

const avatarsMap: AvatarRegistry = new Map();
const avatarByElement: WeakMap<HTMLElement, TrackedAvatar> = new WeakMap();
const collectedAvatars = new FinalizationRegistry<{map: AvatarRegistry, key: string, ref: WeakRef<TrackedAvatar>}>(({map, key, ref}) => {
  const set = map.get(key);
  if(!set?.delete(ref) || set.size) {
    return;
  }

  map.delete(key);
});

const forEachAvatar = (map: AvatarRegistry, key: string, callback: (avatar: TrackedAvatar) => void) => {
  const set = map.get(key);
  if(!set?.size) {
    return;
  }

  set.forEachLive(callback);

  if(!set.size) {
    map.delete(key);
  }
};

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.avatarsMap = avatarsMap);

// * Avatars queued for a peer nobody rendered yet: weak for the same reason as avatarsMap
const believeMe: AvatarRegistry = new Map();
const seen: Set<PeerId> = new Set();

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.believeMe = believeMe);

function getAvatarQueueKey(peerId: PeerId | undefined, threadId?: number) {
  return `${peerId}${threadId ? '_' + threadId : ''}`;
}

const onAvatarUpdate = ({peerId, threadId}: {peerId: PeerId, threadId?: number}) => {
  forEachAvatar(avatarsMap, getAvatarQueueKey(peerId, threadId), (avatar) => avatar.render());
};

const onAvatarStoriesUpdate = ({peerId}: {peerId: PeerId}) => {
  forEachAvatar(avatarsMap, getAvatarQueueKey(peerId), (avatar) => avatar.updateStoriesSegments());
};

hotListen(import.meta.hot, rootScope, 'avatar_update', onAvatarUpdate);
hotListen(import.meta.hot, rootScope, 'peer_title_edit', async(data) => {
  if(!data.threadId && (await rootScope.managers.appAvatarsManager.isAvatarCached(data.peerId))) return;

  onAvatarUpdate(data);
});

hotListen(import.meta.hot, rootScope, 'peer_stories', ({peerId}) => {
  onAvatarStoriesUpdate({peerId});
});
hotListen(import.meta.hot, rootScope, 'stories_read', onAvatarStoriesUpdate);
hotListen(import.meta.hot, rootScope, 'story_deleted', onAvatarStoriesUpdate);
hotListen(import.meta.hot, rootScope, 'story_expired', onAvatarStoriesUpdate);
hotListen(import.meta.hot, rootScope, 'story_new', onAvatarStoriesUpdate);

const getStoriesSegments = async(peerId: PeerId, storyId?: number): Promise<AckedResult<StoriesSegmentsType | undefined>> => {
  const managers = bindManagersToSession(rootScope.managers);
  if(storyId) {
    const storyUnreadType = await managers.appStoriesManager.getUnreadType(peerId, storyId);

    const segments: StoriesSegmentsType | undefined = storyUnreadType ? [{
      length: 1,
      type: storyUnreadType
    }] : undefined;

    return {
      cached: true,
      result: Promise.resolve(segments)
    };
  }

  return managers.acknowledged.appStoriesManager.getPeerStoriesSegments(peerId);
};

const createUnreadGradient = (context: CanvasRenderingContext2D, size: number, dpr: number) => {
  const gradient = context.createLinearGradient(
    size * 0.9156 * dpr,
    size * -0.05695821429 * dpr,
    size * 0.1342364286 * dpr,
    size * 1.02370714286 * dpr
  );
  gradient.addColorStop(0, customProperties.getProperty('avatar-color-story-unread-from'));
  gradient.addColorStop(1, customProperties.getProperty('avatar-color-story-unread-to'));
  return gradient;
};

const createCloseGradient = (context: CanvasRenderingContext2D, size: number, dpr: number) => {
  const gradient = context.createLinearGradient(
    size * 0.5 * dpr,
    size * 0 * dpr,
    size * 0.5 * dpr,
    size * 1 * dpr
  );
  gradient.addColorStop(0, customProperties.getProperty('avatar-color-story-close-from'));
  gradient.addColorStop(1, customProperties.getProperty('avatar-color-story-close-to'));
  return gradient;
};

export function findUpAvatar(target: Element | EventTarget | null) {
  let avatar = findUpClassName(target, 'avatar');
  if(avatar) avatar = findUpClassName(avatar, 'has-stories') || avatar;
  return avatar;
}

async function loadAvatarVideoOverlay(
  peerId: PeerId,
  photo: UserProfilePhoto.userProfilePhoto | ChatPhoto.chatPhoto,
  middleware: Middleware,
  videoSize: PeerPhotoSize = 'photo_video'
): Promise<HTMLVideoElement | undefined> {
  const [url, videoStartTs] = await Promise.all([
    Promise.resolve(apiManagerProxy.loadAvatar(peerId, photo, videoSize)).catch((): undefined => undefined),
    rootScope.managers.appAvatarsManager.getAvatarVideoStartTs(peerId, photo, videoSize === 'photo_video_full').catch((): undefined => undefined)
  ]);
  if(!url || !middleware()) {
    return;
  }

  // Small video avatars repeat three times, as in Android's ImageReceiver; full profile avatars loop
  return createAvatarVideo(url, videoStartTs ?? 0, middleware, videoSize === 'photo_video' ? 3 : undefined);
}

const calculateSegmentsDimensions = (s: number) => {
  const willBeSize = Math.round(s * (1 - 6 / 54));
  const totalSvgSize = s * (1 + 2 / 54);
  const multiplier = s / 54;
  const strokeWidth = 2 * multiplier;

  return {
    size: s,
    willBeSize,
    padding: (s - willBeSize) / 2,
    totalSvgSize,
    multiplier,
    strokeWidth
  };
};

export function wrapPhotoToAvatar(
  avatarElem: ReturnType<typeof avatarNew>,
  photo: Parameters<typeof wrapPhoto>[0]['photo'],
  boxSize: number = 100,
  photoSize?: PhotoSize
) {
  // The profile re-mounts its avatar while peer data loads: with the full photo already cached skip the appearance fade so it does not blink
  const middleware = avatarElem.getMiddleware();
  const cacheContext = apiManagerProxy.getCacheContext(photo as any, photoSize?.type);
  return wrapPhoto({
    container: avatarElem.node,
    photo,
    boxHeight: boxSize,
    boxWidth: boxSize,
    withoutPreloader: true,
    size: photoSize,
    noFadeIn: !!cacheContext?.downloaded,
    middleware
  }).then((result) => {
    avatarElem.node.classList.replace('media-container', 'avatar-relative');
    avatarElem.node.style.width = avatarElem.node.style.height = '';
    [result.images.thumb, result.images.full].forEach((image) => {
      if(!image) {
        return;
      }

      image.classList.replace('media-photo', 'avatar-photo');
    });

    if(result.images.thumb) {
      result.images.thumb.classList.add('avatar-photo-thumbnail');
    }

    if((photo as any)?.video_sizes?.length) {
      attachAvatarVideoFromPhoto(avatarElem.node, photo as any, middleware);
    }

    return result.loadPromises.thumb;
  });
}

async function attachAvatarVideoFromPhoto(
  container: HTMLElement,
  photo: import('@layer').Photo.photo,
  middleware: Middleware
) {
  const [{default: chooseProfileVideoSize}, {default: appDownloadManager}] = await Promise.all([
    import('@appManagers/utils/photos/chooseProfileVideoSize'),
    import('@lib/appDownloadManager')
  ]);
  const videoSize = chooseProfileVideoSize(photo, 'full');
  if(!videoSize) return;

  const url = await appDownloadManager.downloadMediaURL({
    media: photo,
    thumb: videoSize
  });
  if(!middleware()) return;

  container.appendChild(createAvatarVideo(url, videoSize.video_start_ts ?? 0, middleware));
}

export function StoriesSegments(props: {
  size: number,
  colors?: Partial<{
    read: string
  }>,
  simple?: boolean,
  isStoryFolded?: Accessor<boolean>,
  isForum?: Accessor<boolean>
}) {
  const [storiesSegments, setStoriesSegments] = createSignal<StoriesSegmentsType>();
  const storyDimensions: Accessor<ReturnType<typeof calculateSegmentsDimensions> | undefined> = createMemo((previousDimensions) => {
    if(storiesSegments() === undefined) {
      return;
    }

    if(previousDimensions?.size === props.size) {
      return previousDimensions;
    }

    return calculateSegmentsDimensions(props.size as number);
  });
  const storiesCircle = createMemo(() => {
    const dimensions = storyDimensions();
    if(!dimensions) {
      return;
    }

    let simple: JSX.Element;
    if(props.isStoryFolded !== undefined || props.simple) {
      const status = createMemo(() => {
        const segments = storiesSegments();
        if(!segments?.length) {
          return;
        }
        const firstCloseSegment = segments.find((segment) => segment.type === 'close');
        const segment = firstCloseSegment || segments.find((segment) => segment.type === 'unread') || segments[0];
        return segment.type;
      });

      simple = (
        <div
          class="avatar-stories-simple"
          classList={{['is-' + status()]: !!status()}}
        >

        </div>
      );
      if(props.simple) return simple;
    }

    const segmentToSection = (segment: StoriesSegment, unreadAsClose?: boolean): DashedCircleSection => {
      if(segment.type === 'read') {
        return {
          color: props.colors?.read || customProperties.getProperty('avatar-color-story-read'),
          length: segment.length,
          lineWidth: dimensions.strokeWidth / 2
        };
      }

      if(segment.type === 'close' || unreadAsClose) {
        return {
          color: closeGradient ??= createCloseGradient(context, canvas.width, dpr),
          length: segment.length,
          lineWidth: dimensions.strokeWidth
        };
      } else {
        return {
          color: unreadGradient ??= createUnreadGradient(context, canvas.width, dpr),
          length: segment.length,
          lineWidth: dimensions.strokeWidth
        };
      }
    };

    const dashedCircle = new DashedCircle();
    const {canvas, context, dpr} = dashedCircle;
    dashedCircle.prepare({
      radius: dimensions.size / 2,
      // * the avatar's own corners, as far from them as from its sides
      cornerRadius: props.isForum?.() ?
        dimensions.willBeSize * parseFloat(customProperties.getProperty('avatar-border-radius-forum')) / 100 + dimensions.padding :
        undefined,
      gap: 4 * dimensions.multiplier,
      width: dimensions.totalSvgSize,
      height: dimensions.totalSvgSize
    });

    let unreadGradient: CanvasGradient | undefined, closeGradient: CanvasGradient | undefined;
    canvas.style.setProperty('--offset', `${(dimensions.totalSvgSize - dimensions.size) / -2}px`);
    canvas.classList.add('avatar-stories-svg');

    const render = () => {
      const segments = storiesSegments();
      if(!segments) {
        return;
      }
      const firstCloseSegment = segments.find((segment) => segment.type === 'close');
      let sections = segments.map((segment) => segmentToSection(segment, !!firstCloseSegment));
      const totalLength = sections.reduce((sum, section) => sum + section.length, 0);
      if(totalLength > 30) {
        sections = sections.map((section) => ({
          ...section,
          length: Math.floor(section.length / totalLength * 30)
        })).filter((section) => section.length > 0);
      }

      dashedCircle.render(sections);
    };

    const repaint = () => {
      unreadGradient = closeGradient = undefined;
      render();
    };

    createEffect(on(storiesSegments, repaint));
    // * not useIsNightTheme: night and tinted differ too, and in a memo it follows the setting, which changes before
    // * the colors do
    subscribeOn(rootScope)('theme_changed', repaint);

    return simple ? (
      <>
        {canvas}
        {simple}
      </>
    ) : canvas;
  });

  return {setStoriesSegments, storyDimensions, storiesCircle};
}

export const AvatarNew = (props: {
  accountNumber?: ActiveAccountNumber,
  peerId?: PeerId,
  threadId?: number,
  isDialog?: boolean,
  isBig?: boolean,
  withVideoAvatar?: boolean,
  noFadeIn?: boolean,
  isSubscribed?: boolean,
  peerTitle?: string,
  // * whose colour a `peerTitle` avatar takes — someone known only by name has none of their own
  peerTitleColorId?: PeerId,
  lazyLoadQueue?: LazyLoadQueue | false,
  wrapOptions?: WrapSomethingOptions,
  withStories?: boolean,
  storyId?: number,
  useCache?: boolean,
  size: number | 'full',
  props?: JSX.HTMLAttributes<HTMLDivElement>,
  storyColors?: Parameters<typeof StoriesSegments>[0]['colors'],
  peer?: Chat.channel | Chat.chat | User.user,
  isStoryFolded?: Accessor<boolean>,
  // * a circle for a forum too
  forceRound?: boolean,
  processImageOnLoad?: (image: HTMLImageElement) => void,
  meAsNotes?: boolean,
  asAllChats?: boolean,
  autoDeletePeriod?: number,
  onStoriesStatus?: (has: boolean) => void,
  class?: string
}) => {
  const [ready, setReady] = createSignal(false);
  const [icon, setIcon] = createSignal<Icon>();
  const [media, setMedia] = createSignal<JSX.Element>();
  const [video, setVideo] = createSignal<JSX.Element>();
  const [thumb, setThumb] = createSignal<JSX.Element>();
  const [abbreviature, setAbbreviature] = createSignal<JSX.Element>();
  const [color, setColor] = createSignal<string>();
  const [isForum, setIsForum] = createSignal(false);
  const [isTopic, setIsTopic] = createSignal(false);
  const [isMonoforum, setIsMonoforum] = createSignal(false);
  const [isSubscribed, setIsSubscribed] = createSignal(false);
  const {setStoriesSegments, storyDimensions, storiesCircle} = StoriesSegments({
    size: props.size as number,
    colors: props.storyColors,
    isStoryFolded: props.isStoryFolded,
    isForum
  });

  const [autoDeletePeriod, setAutoDeletePeriod] = createSignal<number>();

  createComputed(() => setAutoDeletePeriod(props.autoDeletePeriod ?? 0));

  const autoDeletePeriodBackground = createMemo(() => {
    if(!autoDeletePeriod()) return;

    const mediaElement = toArray(resolveElements(media, (el) => el instanceof HTMLImageElement)())[0];
    if(!mediaElement) return;

    const smallSize = 20;

    const canvas = document.createElement('canvas');
    canvas.width = smallSize;
    canvas.height = smallSize;

    const imgW = mediaElement.naturalWidth;
    const imgH = mediaElement.naturalHeight;

    const ctx = canvas.getContext('2d');
    if(!ctx) return;

    drawMediaCrop(ctx, mediaElement, {x: imgW * 0.75, y: imgH * 0.75, width: imgW * 0.25, height: imgH * 0.25});

    return computeLockColor(canvas);
  });

  const readyPromise = deferredPromise<void>();
  const readyThumbPromise = deferredPromise<void>();
  const myId = rootScope.myId;
  const managers = props.accountNumber ? getAccountManagers(props.accountNumber) : bindManagersToSession(rootScope.managers);
  const middlewareHelper = props.wrapOptions?.middleware ? props.wrapOptions.middleware.create() : getMiddleware();
  let addedToQueue = false, lastRenderPromise: ReturnType<typeof _render> | undefined;

  onCleanup(() => {
    lastRenderPromise = undefined;
    middlewareHelper.destroy();
    // * gone, it has nothing more to wait for: a load it started stops here, and whoever awaits its thumb (a chat's
    // * batch, for a group emptied before its mount) would wait for it until its timeout
    readyPromise.resolve();
    readyThumbPromise.resolve();
    cleanLastKey();

    (props.lazyLoadQueue as LazyLoadQueue)?.delete({div: node});
  });

  const _setMedia = (media?: JSX.Element) => {
    setMedia(media);
    setReady(true);
    readyPromise.resolve();
    readyThumbPromise.resolve();
  };

  const _setThumb = (thumb?: JSX.Element) => {
    setThumb(thumb);
    setReady(true);
    readyThumbPromise.resolve();
  };

  const getKey = () => getAvatarQueueKey(props.peerId, props.threadId);
  // The tab's peer mirrors only cover its current account. Read other peers through their own account.
  const isOtherAccount = () => !!props.accountNumber && props.accountNumber !== getCurrentAccount();
  const cleanLastKey = () => {
    if(!lastKey) {
      return;
    }

    if(believeRef) {
      const set = believeMe.get(lastKey);
      if(set?.delete(believeRef) && !set.size) {
        believeMe.delete(lastKey);
      }

      believeRef = undefined;
    }

    const avatarsSet = avatarsMap.get(lastKey);
    if(!selfRef || !avatarsSet?.delete(selfRef)) {
      return;
    }

    collectedAvatars.unregister(ret); // it is off the map already - do not let the finalizer re-run
    selfRef = undefined;

    if(!avatarsSet.size) {
      avatarsMap.delete(lastKey);
    }
  };

  const putAvatar = async(options: {
    photo: UserProfilePhoto.userProfilePhoto | ChatPhoto.chatPhoto,
    size: PeerPhotoSize,
    onlyThumb?: boolean
  }) => {
    const middleware = middlewareHelper.get();
    const {peerId, useCache} = props;
    const {photo, size} = options;
    // Clear the video overlay for the FINAL size (photo_big for big avatars, photo_small otherwise), or a recycled small avatar keeps playing the previous peer's video
    const finalSizeForClear: PeerPhotoSize = props.isBig ? 'photo_big' : 'photo_small';
    if(size === finalSizeForClear) setVideo();
    if(peerId === undefined) {
      return;
    }
    const result = apiManagerProxy.loadAvatar(peerId, photo, size, props.accountNumber);
    const loadPromise = result;
    const cached = !(result instanceof Promise);

    const animate = !cached && liteMode.isAvailable('animations') && !props.noFadeIn;
    const image = document.createElement('img');
    const element = image;
    element.className = classNames('avatar-photo', animate && 'fade-in');
    element.alt = ''; // decorative — the peer name is the accessible name

    let renderThumbPromise: Promise<any> | undefined;
    let callback: () => void;
    let thumbImage: HTMLImageElement | undefined, thumbElement: JSX.Element;
    if(cached) {
      callback = () => {
        if(!middleware()) {
          return;
        }

        _setMedia(element);
      };
    } else {
      if(size === 'photo_big') {
        const res = await putAvatar({photo, size: 'photo_small'});
        if(!middleware() || !res) {
          return;
        }

        renderThumbPromise = res.loadThumbPromise || res.loadPromise;
        thumbImage = res.thumbImage;
      } else if(photo.stripped_thumb) {
        thumbElement = thumbImage = document.createElement('img');
        thumbImage.className = 'avatar-photo avatar-photo-thumbnail';
        thumbImage.alt = '';
        const url = getPreviewURLFromBytes(photo.stripped_thumb);
        renderThumbPromise = renderImageFromUrlPromise(
          thumbImage,
          url,
          props.useCache,
          props.processImageOnLoad
        ).then(() => {
          if(media() || !middleware()) {
            return;
          }

          _setThumb(thumbElement);
        });
      }

      callback = () => {
        if(!middleware()) {
          return;
        }

        _setMedia(element);
        if(animate) {
          setTimeout(() => {
            image.classList.remove('fade-in');
            setThumb();
          }, animate ? FADE_IN_DURATION : 0);
        } else {
          setThumb();
        }
      };
    }

    // Resolves to whether the image rendered (the download can fail, e.g. FILE_ID_INVALID for a stale photo_id): on failure keep the placeholder and settle the ready promises, which chat opening, the media viewer and the profile await, and swallow the rejection
    const renderPromise = callbackify(loadPromise, (url) => {
      const result = renderImageFromUrl(image, url || '', undefined, useCache, props.processImageOnLoad);
      callbackify(result, callback);
      return result instanceof Promise ? result : Promise.resolve(result);
    }).then(() => true, () => {
      if(middleware()) {
        setReady(true);
        readyPromise.resolve();
        readyThumbPromise.resolve();
      }

      return false;
    });

    // Video avatar once the static image loaded (gated by lite-mode video): in the profile (isBig) and opted-in surfaces (withVideoAvatar), never in message bubbles. In small surfaces only a Premium USER animates, as in Android's ImageReceiver (bots, groups, channels are static); owner Premium is read from the cached peers mirror, so no request on the render path. Guard on the final size so it triggers once
    const finalSize: PeerPhotoSize = props.isBig ? 'photo_big' : 'photo_small';
    const photoHasVideo = (photo._ === 'userProfilePhoto' || photo._ === 'chatPhoto') && photo.pFlags?.has_video;
    const ownerIsPremiumUser = photo._ === 'userProfilePhoto' && !!peerId &&
      !!apiManagerProxy.getUser(peerId.toUserId())?.pFlags?.premium;
    const wantsVideo = (props.isBig || (props.withVideoAvatar && ownerIsPremiumUser)) &&
      liteMode.isAvailable('video') &&
      !isOtherAccount();
    if(wantsVideo && photoHasVideo && size === finalSize) {
      renderPromise.then((rendered) => {
        if(!rendered || !middleware()) return;
        const videoSize: PeerPhotoSize = props.isBig ? 'photo_video_full' : 'photo_video';
        loadAvatarVideoOverlay(peerId, photo, middleware, videoSize).then((videoElement) => {
          if(!middleware() || !videoElement) return;
          setVideo(videoElement);
        });
      });
    }

    return {
      cached,
      loadPromise: renderPromise,
      loadThumbPromise: cached ? renderPromise : renderThumbPromise || Promise.resolve(),
      thumbImage,
      thumbElement,
      image,
      element
    };
  };

  const set = ({
    abbreviature,
    icon,
    color,
    isForum,
    isTopic,
    isSubscribed,
    isMonoforum,
    storiesSegments
  }: {
    abbreviature?: JSX.Element,
    icon?: Icon,
    color?: string,
    isForum?: boolean,
    isTopic?: boolean,
    isSubscribed?: boolean,
    isMonoforum?: boolean,
    storiesSegments?: StoriesSegmentsType
  }) => {
    setThumb();
    setMedia();
    setVideo();
    setIcon(icon);
    setAbbreviature(abbreviature);
    setColor(color);
    setIsForum(!!isForum);
    setIsTopic(!!isTopic);
    setIsSubscribed(!!isSubscribed);
    setIsMonoforum(!!isMonoforum);
    setStoriesSegments(storiesSegments);
  };

  const updateStoriesSegments = async() => {
    if(!props.withStories || props.peerId === undefined || (props.peerId === rootScope.myId && props.isDialog)) {
      return;
    }

    const segments = await (await getStoriesSegments(props.peerId, props.storyId)).result;
    if(lastRenderPromise) {
      const result = await lastRenderPromise;
      await result?.loadThumbPromise;
    }
    setStoriesSegments(segments);
  };

  const _render = async(onlyThumb?: boolean) => {
    const middleware = middlewareHelper.get();
    const {isDialog, withStories, storyId, isBig, peerTitle: title, wrapOptions} = props;

    let {peerId, threadId} = props;
    if(title !== undefined) {
      peerId = NULL_PEER_ID;
    }

    if(props.asAllChats) {
      set({
        icon: 'round_chats_filled'
      });
      return;
    }

    if(peerId === myId && isDialog) {
      set({
        icon: props.meAsNotes ? 'mynotes' : 'saved_filled',
        isForum: !props.meAsNotes && appState.savedAsForum
      });

      !props.meAsNotes && createRoot((dispose) => {
        createEffect(
          on(
            () => appState.savedAsForum,
            setIsForum,
            {defer: true}
          )
        );

        middleware.onDestroy(dispose);
      });
      return;
    }

    if(threadId && peerId !== undefined && apiManagerProxy.isMonoforum(peerId)) {
      peerId = threadId;
      threadId = undefined;
    }

    const otherAccountManagers = !props.peer && props.accountNumber ? getOtherAccountManagers(props.accountNumber) : undefined;
    const peer = props.peer ?? (
      peerId === undefined ? undefined : (
        otherAccountManagers ?
          await otherAccountManagers.appPeersManager.getPeer(peerId).catch((): undefined => undefined) :
          apiManagerProxy.getPeer(peerId)
      )
    );
    if(!middleware()) {
      return;
    }

    if(title) {
      const color = (peer ? getPeerAvatarColorByPeer(peer) : undefined) ?? (props.peerTitleColorId ? getPeerAvatarColorById(props.peerTitleColorId) : undefined);
      const abbr = wrapAbbreviation(title);
      set({
        abbreviature: documentFragmentToNodes(abbr),
        color
      });
      return;
    }

    if(threadId) {
      const topic = peerId !== undefined ? await managers.dialogsStorage.getForumTopic(peerId, threadId) : undefined;
      set({isTopic: true});

      return wrapTopicIcon({
        ...wrapOptions,
        middleware,
        topic,
        lazyLoadQueue: false
      }).then((icon) => {
        _setMedia(icon);
        return undefined;
      });
    }

    if(!middleware()) {
      return;
    }

    if(peerId !== undefined && peerId !== NULL_PEER_ID && peerId.isUser() && (peer as User.user)?.pFlags?.deleted) {
      set({color: 'archive', icon: 'deletedaccount_filled'});
      return;
    }

    const _isForum = !props.forceRound && !!(peer as Chat.channel)?.pFlags?.forum;
    const _isSubscribed = props.isSubscribed ?? !!(peer as Chat.channel)?.subscription_until_date;
    if(withStories && !isOtherAccount() && peerId !== undefined && peer && canPollPeerStories(peer)) {
      watchPeerStories(node, peerId, managers);
    } else {
      unwatchPeerStories(node);
    }

    const storiesSegmentsResult = withStories && peerId !== undefined && ((peer as User.user | Chat.channel)?.stories_max_id || storyId) ?
      await getStoriesSegments(peerId, storyId) :
      undefined;
    const storiesSegments = storiesSegmentsResult?.cached ? await storiesSegmentsResult.result : undefined;
    if(!middleware()) {
      return;
    }

    const size: PeerPhotoSize = isBig ? 'photo_big' : 'photo_small';

    const linkedMonoforumPeer = peer?._ === 'channel' && peer.pFlags?.monoforum && peer.linked_monoforum_id ? await managers.appChatsManager.getChat(peer.linked_monoforum_id.toPeerId?.()) : undefined;

    const photoPeer = linkedMonoforumPeer || peer;
    const photo = photoPeer ? getPeerPhoto(photoPeer) : undefined;
    const avatarAvailable = !!photo;
    const avatarRendered = avatarAvailable && !!media();
    const sameAccount = props.accountNumber === getCurrentAccount();
    let isAvatarCached = sameAccount && avatarAvailable && peerId !== undefined && apiManagerProxy.isAvatarCached(peerId, size);
    // A big avatar's photo_big is often uncached on first open but the small thumb is: treat it as cached so the thumb renders instead of flashing the placeholder
    if(!isAvatarCached && isBig && avatarAvailable && sameAccount && peerId !== undefined) {
      isAvatarCached = apiManagerProxy.isAvatarCached(peerId, 'photo_small');
    }
    if(!middleware()) {
      return;
    }

    let isSet = false;
    if(!avatarRendered && !isAvatarCached) {
      let color: string | undefined;
      if(peer && peerId && (peerId !== myId || !isDialog)) {
        color = getPeerAvatarColorByPeer(peer);
      }

      if(peerId === REPLIES_PEER_ID) {
        set({color, icon: 'reply_filled'});
        return;
      }

      if(peerId === HIDDEN_PEER_ID) {
        set({color: 'violet', icon: 'author_hidden'});
        return;
      }

      const abbr = /* title ? wrapAbbreviation(title) :  */peer ? getPeerInitials(peer) : wrapAbbreviation('');
      set({
        abbreviature: documentFragmentToNodes(abbr),
        color,
        isForum: _isForum,
        isSubscribed: _isSubscribed,
        isMonoforum: !!linkedMonoforumPeer,
        storiesSegments
      });
      isSet = true;
    }

    if(storiesSegmentsResult && !storiesSegmentsResult.cached) {
      updateStoriesSegments();
    }

    if(avatarAvailable/*  && false */) {
      const promise = putAvatar({photo, size, onlyThumb});
      if(isSet) {
        // * the initials stand in for the picture until it comes, which may be from the network: a picture with no
        // * preview of its own to draw first leaves whoever waits for the thumb (a chat list's page, a chat's
        // * avatars) nothing more to wait for, and it fades in over them
        if(!photo.stripped_thumb) {
          readyThumbPromise.resolve();
        }

        return promise;
      }

      const changeSegments = !!storiesSegments;
      const changeForum = _isForum !== isForum();
      const changeIsSubcribed = _isSubscribed !== isSubscribed();
      promise.then((res) => res?.loadThumbPromise).then(() => {
        if(!middleware()) {
          return;
        }

        if(changeSegments) {
          setStoriesSegments(storiesSegments);
        }

        if(changeForum) {
          setIsForum(_isForum);
        }

        if(changeIsSubcribed) {
          setIsSubscribed(_isSubscribed);
        }

        if(TEST_SWAPPING && peerId === TEST_SWAPPING) {
          let i = true;
          setInterval(() => {
            i = !i;
            setStoriesSegments(i ? undefined : storiesSegments);
            console.log(media());
          }, 3e3);
        }
      });
      return promise;
    }
  };

  const processResult = (result: Awaited<ReturnType<typeof _render>>) => {
    if(!result && !isTopic()) {
      _setMedia();
    }

    lastRenderPromise = undefined;
    return result;
  };

  let lastKey: string | undefined;
  let selfRef: WeakRef<TrackedAvatar> | undefined;
  let believeRef: WeakRef<TrackedAvatar> | undefined;
  const render = async(_props?: Modify<typeof props, {size?: never, peerId?: PeerId}>) => {
    const key = getKey();
    if(key !== lastKey) {
      cleanLastKey();
      lastKey = key;

      let set = avatarsMap.get(key);
      if(!set) {
        avatarsMap.set(key, set = new WeakRefSet());
      }

      selfRef = set.track(ret);
      collectedAvatars.register(ret, {map: avatarsMap, key, ref: selfRef}, ret);
    }

    if(_props?.peerId !== undefined && props.peerId !== _props.peerId) {
      node.dataset.peerId = '' + _props.peerId;
      unwatchPeerStories(node);
    }

    if(_props) Object.assign(props, _props);
    middlewareHelper.clean();
    const middleware = middlewareHelper.get();

    if(props.lazyLoadQueue) {
      if(props.peerId !== undefined && !seen.has(props.peerId)) {
        if(addedToQueue) return;
        addedToQueue = true;

        const key = getKey();
        let set = believeMe.get(key);
        if(!set) {
          believeMe.set(key, set = new WeakRefSet());
        }

        // * one ref for this avatar's lifetime, reused when the key changes - so not set.track(),
        // * which mints a new one every call and would leave the old key holding a stale entry
        believeRef ??= new WeakRef(ret);
        set.add(believeRef);
        collectedAvatars.register(ret, {map: believeMe, key, ref: believeRef});

        props.lazyLoadQueue.push({
          div: node,
          // * without this the queue cannot purge the item when the owner dies, and the item holds
          // * `node` - the same detached subtree this map used to keep
          middleware,
          load: () => {
            if(props.peerId !== undefined) seen.add(props.peerId);
            return render();
          }
        });

        const promise = lastRenderPromise = _render(true);
        const result = await promise;
        if(!middleware()) {
          return;
        }

        return processResult(result);
      } else if(addedToQueue) {
        props.lazyLoadQueue.delete({div: node});
      }
    }

    if(props.peerId !== undefined) seen.add(props.peerId);

    const promise = lastRenderPromise = _render();

    const set = believeMe.get(key);
    if(set) {
      if(believeRef) {
        set.delete(believeRef);
        believeRef = undefined;
      }

      believeMe.delete(key);
      set.forEachLive((avatar) => avatar.render());
    }

    const result = await promise;
    if(!middleware()) {
      return;
    }

    if(addedToQueue) {
      addedToQueue = false;
    }

    return processResult(result);
  };

  if(props.onStoriesStatus) {
    createEffect(() => {
      props.onStoriesStatus?.(!!storyDimensions());
    });
  }

  const innerClassList = (): JSX.CustomAttributes<HTMLDivElement>['classList'] => {
    return {
      'is-forum': isForum(),
      'is-topic': isTopic(),
      'is-monoforum': isMonoforum(),
      'is-relative': !!autoDeletePeriod(),
      'avatar-relative': !!thumb() || isSubscribed() || !!video()
    };
  };

  const classList = (): JSX.CustomAttributes<HTMLDivElement>['classList'] => {
    return {
      ...(!storiesCircle() && innerClassList()),
      'has-stories': !!storyDimensions()
    };
  };

  const style = (): JSX.HTMLAttributes<HTMLDivElement>['style'] => {
    const dimensions = storyDimensions();
    return {
      'padding': dimensions ? dimensions.padding + 'px' : undefined,
      '--size': isTopic() && props.wrapOptions?.customEmojiSize?.width ? props.wrapOptions.customEmojiSize.width + 'px' : undefined
    };
  };

  const accessibleName = createMemo(() => {
    if(props.peerTitle !== undefined) {
      return props.peerTitle;
    }

    const peer = props.peer ?? (props.peerId !== undefined ? apiManagerProxy.getPeer(props.peerId) : undefined);
    if(!peer) {
      return '';
    }

    return (peer as Chat.chat).title ?? [
      (peer as User.user).first_name,
      (peer as User.user).last_name
    ].filter(Boolean).join(' ');
  });

  const inner = (
    <>
      {icon() && Icon(icon()!, 'avatar-icon', 'avatar-icon-' + icon())}
      {thumb()}
      {[media(), abbreviature()].find(Boolean)}
      {video()}
      {isSubscribed() && currencyStarIcon({class: 'avatar-star', stroke: true})}
      {autoDeletePeriod() && (
        <div
          class="avatar-auto-delete-timer"
        >
          <Show when={autoDeletePeriodBackground() || color()}>
            <div
              class="avatar-auto-delete-timer__background"
              classList={{
                'avatar-auto-delete-timer__background--color': !!color()
              }}
              style={{
                background: autoDeletePeriodBackground() ? `url(${autoDeletePeriodBackground()})` : undefined
              }}
            />
          </Show>
          <div class="avatar-auto-delete-timer__icon">
            {createAutoDeleteIcon(autoDeletePeriod())}
          </div>
        </div>
      )}
    </>
  );

  // ! if I remove first inner div, then it will be broken
  const wtf = (
    <Show when={storyDimensions()} fallback={inner}>
      <div>
        {storiesCircle()}
        {props.isStoryFolded !== undefined && <div class="avatar-background"></div>}
        <div
          class={`avatar avatar-like avatar-${storyDimensions()!.willBeSize} avatar-gradient`}
          classList={innerClassList()}
          data-color={color()}
        >
          {inner}
        </div>
      </div>
    </Show>
  );

  let node!: HTMLDivElement;
  const element = (
    <div
      ref={node}
      class={`avatar avatar-like avatar-${props.size} avatar-gradient ${props.class ?? ''}`}
      classList={classList()}
      data-color={color()}
      data-peer-id={props.peerId}
      data-thread-id={props.threadId}
      data-story-id={props.storyId}
      style={style()}
      role={accessibleName() ? 'img' : undefined}
      aria-label={accessibleName() || undefined}
      {...(props.props || {})}
    >
      {wtf}
    </div>
  );

  const ret = {
    element,
    ready,
    readyPromise,
    readyThumbPromise,
    node,
    render,
    setIcon,
    setStoriesSegments,
    setIsSubscribed,
    setAutoDeletePeriod,
    updateStoriesSegments,
    getMiddleware: () => middlewareHelper.get(),
    set,
    color
  };

  avatarByElement.set(node, ret);
  middlewareHelper.onDestroy(() => unwatchPeerStories(node));

  if(
    props.peerId !== undefined ||
    props.peerTitle !== undefined ||
    props.peer !== undefined
  ) {
    render();
  }

  return ret;
};

export function AvatarNewTsx(props: Parameters<typeof AvatarNew>[0] & {
  class?: string,
  loadPromises?: Promise<any>[]
}) {
  const el = AvatarNew(props);
  props.loadPromises?.push(el.readyThumbPromise);
  createEffect(on(() => props.peerId, () => {
    el.render()
  }));
  return el.element;
}

export function avatarNew(props: {
  middleware: Middleware
} & Parameters<typeof AvatarNew>[0]) {
  return createRoot((dispose) => {
    props.middleware.onDestroy(dispose);
    (props.wrapOptions ??= {}).middleware = props.middleware;
    return AvatarNew(props);
  });
}
