import type {MyDocument} from '@appManagers/appDocsManager';
import type {SearchSuperContext} from '@components/appSearchSuper';
import rootScope from '@lib/rootScope';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IS_APPLE, IS_SAFARI} from '@environment/userAgent';
import {MOUNT_CLASS_TO} from '@config/debug';
import {getAppWindow} from '@helpers/appWindow';
import simulateEvent from '@helpers/dom/dispatchEvent';
import {Document, Message, PhotoSize} from '@layer';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import I18n from '@lib/langPack';
import SearchListLoader from '@helpers/searchListLoader';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import clamp from '@helpers/number/clamp';
import ListenerSetter from '@helpers/listenerSetter';
import MusicListenTracker from '@helpers/musicListenTracker';
import {TabManagers} from '@lib/managers';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import appDownloadManager from '@lib/appDownloadManager';
import onMediaLoad from '@helpers/onMediaLoad';
import EventListenerBase from '@helpers/eventListenerBase';
import animationIntersector from '@components/animationIntersector';
import apiManagerProxy from '@lib/apiManagerProxy';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import safePlay from '@helpers/dom/safePlay';
import {pinObjectURL} from '@helpers/objectUrl';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import createMediaMetadataObjectURLPins from '@helpers/mediaMetadataObjectURLPins';
import type {Middleware} from '@helpers/middleware';
import ListLoader, {ListLoaderOptions} from '../helpers/listLoader';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import {ChatType, getMessageChatType} from '@components/chat/chatType';

// TODO: Safari: проверить стрим, включить его и сразу попробовать включить видео или другую песню
// TODO: Safari: попробовать замаскировать подгрузку последнего чанка
// TODO: Safari: пофиксить момент, когда заканчивается песня и пытаешься включить её заново - прогресс сразу в конце

export type MediaItem = {mid: number, peerId: PeerId};

const SHOULD_USE_SAFARI_FIX = (() => {
  try {
    return IS_SAFARI && +navigator.userAgent.match(/ Version\/(\d+)/)[1] < 14;
  } catch(err) {
    return false;
  }
})();

const SEEK_OFFSET = 10;

export type MediaSearchContext = SearchSuperContext & Partial<{
  isScheduled: boolean,
  skipSensitive: boolean,
  useSearch: boolean
}>;

type MediaDetails = {
  peerId: PeerId,
  mid: number,
  /**
   * Effective key under which the media is stored in `this.media` / `this.scheduled`.
   * Equals `mid + (slot ?? 0)` — see `AddMediaArgs.slot`.
   */
  storageKey: number,
  docId: DocId,
  doc: MyDocument,
  message: Message.message,
  consumers?: Set<Middleware>,
  unpin?: () => void,
  clean?: boolean,
  /**
   * An edit put another file in the message: the storage key is the new file's now
   */
  replaced?: boolean,
  /**
   * Resolved when the track is asked to load (`resolveWaitingForLoadMedia`)
   */
  load?: CancellablePromise<void>,
  isScheduled?: boolean,
  isSingle?: boolean
};

export type MediaListLoader = ListLoader<MediaItem, Message.message> & {
  goRound: (length: number, dispatchJump?: boolean) => void
  getPrevious: (withOtherSide?: boolean) => MediaItem[]
  getNext: (withOtherSide?: boolean) => MediaItem[]
  cleanup: () => void
  setCurrent: (item: MediaItem) => void
  repositionTo?: (mid: number, peerId: PeerId) => boolean
  /**
   * The message of an item, for a list of messages no chat holds (the saved music's are built locally)
   */
  getMessage?: (item: MediaItem) => Message.message
};
export type MediaListLoaderOptions = Omit<ListLoaderOptions<MediaItem, Message.message>, 'loadMore'> & {
  onEmptied?: () => void,
};
export type MediaListLoaderFactory = (options: MediaListLoaderOptions) => MediaListLoader;

export type PlaybackMediaType = 'voice' | 'video' | 'audio';

export type AddMediaArgs = {
  message: Message.message;
  autoload: boolean;
  clean?: boolean;
  middleware?: Middleware;
  /**
   * Optional pre-extracted document. When provided, it overrides the default
   * extraction from `message.media`. Useful when the document lives in a
   * sibling field of the message (e.g. poll `solution_media`).
   */
  doc?: MyDocument;
  /**
   * Optional disambiguator added to `mid` when forming the storage key, so
   * multiple media elements can coexist under the same `(peerId, mid)` pair.
   * Used for sibling-media-on-the-same-message scenarios (e.g. poll
   * description vs. explanation documents).
   *
   * Use small fractional values (e.g. `0.1`, `0.2`); `0` / undefined means
   * the standard storage key equal to `mid`.
   *
   * Note: slotted entries are intentionally not reachable via `getMedia` /
   * `playItem` (the playlist flow), since they're not part of a playlist.
   */
  slot?: number;
};

export class AppMediaPlaybackController extends EventListenerBase<{
  play: (details: ReturnType<AppMediaPlaybackController['getPlayingDetails']>) => void,
  singleMedia: (media: HTMLMediaElement) => void,
  pause: () => void,
  playbackParams: (params: ReturnType<AppMediaPlaybackController['getPlaybackParams']>) => void,
  stop: () => void,
  toggleVideoAutoplaySound: (value: boolean) => void
}> {
  private container: HTMLElement;
  private media: Map<PeerId, Map<number, HTMLMediaElement>> = new Map();
  private scheduled: AppMediaPlaybackController['media'] = new Map();
  private mediaDetails: Map<HTMLMediaElement, MediaDetails> = new Map();
  private playingMedia: HTMLMediaElement;
  private playingMediaType: PlaybackMediaType;

  private waitingMediaForLoad: Map<PeerId, Map<number, CancellablePromise<void>>> = new Map();
  private waitingScheduledMediaForLoad: AppMediaPlaybackController['waitingMediaForLoad'] = new Map();
  private waitingDocumentsForLoad: {[docId: string]: Set<HTMLMediaElement>} = {};

  public willBePlayedMedia: HTMLMediaElement;
  private searchContext: MediaSearchContext;

  private listLoader: MediaListLoader;
  private listLoaderFactory: MediaListLoaderFactory;

  public volume: number;
  /**
   * Voice/round-only boost added on top of the shared `volume` (WebAudio gain, see
   * {@link applyVolumeToMedia}). The 0–100% slider range maps to the shared `volume`
   * (common with video/music); the 100–200% range maps to this boost, so amplifying a
   * voice never bleeds into video/music. Both `volume` and `boost` are clamped to [0, 1];
   * effective voice volume = `volume + boost` ∈ [0, 2].
   */
  public boost: number;
  public muted: boolean;
  public playbackRate: number;
  public loop: boolean;
  public round: boolean;
  private _volume: number;
  private _boost: number;
  private _muted: boolean;
  private _playbackRate: number;
  private _loop: boolean;
  private _round: boolean;
  private lockedSwitchers: boolean;
  private playbackRates: Record<PlaybackMediaType, number> = {
    voice: 1,
    video: 1,
    audio: 1
  };

  private pip: HTMLVideoElement;
  private managers: TabManagers;
  private skipMediaPlayEvent: boolean;

  private gainAudioContext: AudioContext;
  private mediaGainMap: WeakMap<HTMLMediaElement, {source: MediaElementAudioSourceNode, gain: GainNode, limiter: DynamicsCompressorNode}> = new WeakMap();

  // Music-listen reporting (messages.reportMusicListen) — owned by MusicListenTracker; the
  // controller just forwards the play/stop events below.
  private musicListenTracker: MusicListenTracker;
  private setMediaMetadata = createMediaMetadataObjectURLPins();

  construct(managers: TabManagers) {
    this.managers = managers;
    this.musicListenTracker = new MusicListenTracker((inputDoc, listenedDuration) => {
      // Fire-and-forget analytics — swallow errors (e.g. a stale file_reference) so they don't surface.
      this.managers.appMessagesManager.reportMusicListen(inputDoc, listenedDuration).catch(() => {});
    });
    this.container = document.createElement('div');
    // this.container.style.cssText = 'position: absolute; top: -10000px; left: -10000px;';
    this.container.style.cssText = 'display: none;';
    document.body.append(this.container);

    if(navigator.mediaSession) {
      const actions: {[action in MediaSessionAction]?: MediaSessionActionHandler} = {
        play: this.browserPlay,
        pause: this.browserPause,
        stop: this.browserStop,
        seekbackward: this.browserSeekBackward,
        seekforward: this.browserSeekForward,
        seekto: this.browserSeekTo,
        previoustrack: this.browserPrevious,
        nexttrack: this.browserNext
      };

      for(const action in actions) {
        try {
          navigator.mediaSession.setActionHandler(action as MediaSessionAction, actions[action as MediaSessionAction]);
        } catch(err) {
          console.warn('MediaSession action is not supported:', action);
        }
      }
    }

    rootScope.addEventListener('document_downloaded', (docId) => {
      const set = this.waitingDocumentsForLoad[docId];
      if(set) {
        for(const media of set) {
          this.onMediaDocumentLoad(media);
        }
      }
    });

    rootScope.addEventListener('media_play', () => {
      if(this.skipMediaPlayEvent) {
        this.skipMediaPlayEvent = false;
        return;
      }

      if(!this.pause() && this.pip) {
        this.pip.pause();
      }
    });

    const properties: {[key: PropertyKey]: PropertyDescriptor} = {};
    const keys = [
      'volume' as const,
      'boost' as const,
      'muted' as const,
      'playbackRate' as const,
      'loop' as const,
      'round' as const
    ];
    keys.forEach((key) => {
      const _key = ('_' + key) as `_${typeof key}`;
      properties[key] = {
        get: () => this[_key],
        set: (value: number | boolean) => {
          // Shared master volume and the voice-only boost both stay in [0, 1]; their sum
          // (effective voice volume) tops out at 200%, the boost never touches video/music.
          if(key === 'volume' || key === 'boost') {
            value = clamp(value as number, 0, 1);
          }

          if(this[_key] === value) {
            return;
          }

          // @ts-ignore
          this[_key] = value;
          if(this.playingMedia && (key !== 'loop' || this.playingMediaType === 'audio') && key !== 'round') {
            if(key === 'volume' || key === 'muted' || key === 'boost') {
              this.applyVolumeToMedia(this.playingMedia, this.getVolumeForType(this.playingMediaType), this.muted, this.playingMediaType);
            } else {
              // @ts-ignore
              this.playingMedia[key] = value;
            }
          }

          if(key === 'playbackRate' && this.playingMediaType !== undefined) {
            this.playbackRates[this.playingMediaType] = value as number;
          }

          this.dispatchPlaybackParams();
        }
      };
    });
    Object.defineProperties(this, properties);

    this.addEventListener('play', (details) => {
      if(details.doc.type === 'round') {
        animationIntersector.toggleMediaPause(false);
      }

      this.musicListenTracker.onPlay(details);
    });

    this.addEventListener('pause', () => {
      animationIntersector.toggleMediaPause(true);
    });

    this.addEventListener('stop', () => {
      this.musicListenTracker.finish();
    });
  }

  private dispatchPlaybackParams() {
    this.dispatchEvent('playbackParams', this.getPlaybackParams());
  }

  private getOrCreateMediaGain(media: HTMLMediaElement) {
    let entry = this.mediaGainMap.get(media);
    if(entry) return entry;

    try {
      const AC = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext;
      if(!AC) return undefined;
      if(!this.gainAudioContext) this.gainAudioContext = new AC();
      const ctx = this.gainAudioContext;

      const source = ctx.createMediaElementSource(media);
      const gain = ctx.createGain();
      // Brick-wall limiter after the gain — keeps amplified peaks below 0 dB so quadratic
      // boosts raise perceived loudness instead of just clipping to the same ceiling.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0;
      limiter.release.value = 0.05;
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(ctx.destination);
      entry = {source, gain, limiter};
      this.mediaGainMap.set(media, entry);

      if(ctx.state === 'suspended') ctx.resume().catch(() => {});

      return entry;
    } catch(e) {
      return undefined;
    }
  }

  /**
   * Volume to feed playback for a given media type: voice/round add their boost on top of
   * the shared master, everything else uses the shared master alone.
   */
  private getVolumeForType(mediaType: PlaybackMediaType) {
    return mediaType === 'voice' ? clamp(this._volume + this._boost, 0, 2) : this._volume;
  }

  /**
   * A video the controller does not play itself (one autoplaying in a chat, a peek at one) sounds as
   * loud as everything else - or is silent, when everything is.
   */
  public applySharedVolume(video: HTMLVideoElement) {
    this.applyVolumeToMedia(video, this.getVolumeForType('video'), this.muted, 'video');
  }

  private applyVolumeToMedia(
    media: HTMLMediaElement,
    volume: number,
    muted: boolean,
    mediaType: PlaybackMediaType
  ) {
    if(mediaType === 'voice') {
      const entry = this.getOrCreateMediaGain(media);
      if(entry) {
        if(this.gainAudioContext?.state === 'suspended') this.gainAudioContext.resume().catch(() => {});
        // Below 100% linear (natural volume control), above 100% quadratic so the slider
        // delivers perceptual loudness, not just a 2× peak multiplier (e.g. 200% → 4× ≈ +12 dB).
        const amp = volume <= 1 ? volume : volume * volume;
        const target = muted ? 0 : amp;
        try {
          entry.gain.gain.setTargetAtTime(target, this.gainAudioContext.currentTime, 0.01);
        } catch(e) {
          entry.gain.gain.value = target;
        }
        media.volume = 1;
        media.muted = muted;
        return;
      }
    }

    media.volume = Math.min(volume, 1);
    media.muted = muted;
  }

  public getPlaybackParams() {
    const {volume, boost, muted, playbackRate, playbackRates, loop, round} = this;
    return {
      volume,
      boost,
      muted,
      playbackRate,
      playbackRates,
      loop,
      round
    };
  }

  public setPlaybackParams(params: ReturnType<AppMediaPlaybackController['getPlaybackParams']>) {
    this.playbackRates = params.playbackRates;
    this._volume = clamp(params.volume ?? 1, 0, 1);
    // Older states (and the buggy >100% writes this fixes) stored the voice boost inside
    // `volume`, so when `boost` is absent recover it from the part of `volume` above 100%.
    // `volume` itself stays clamped to the [0, 1] media range.
    this._boost = clamp(params.boost ?? Math.max((params.volume ?? 1) - 1, 0), 0, 1);
    this._muted = params.muted;
    this._playbackRate = params.playbackRate;
    this._loop = params.loop;
    this._round = params.round;
  }

  public seekBackward = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media) {
      setCurrentTime(media, Math.max(0, media.currentTime - (details.seekOffset || SEEK_OFFSET)));
    }
  };

  public seekForward = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media) {
      setCurrentTime(media, Math.min(media.duration, media.currentTime + (details.seekOffset || SEEK_OFFSET)));
    }
  };

  public seekTo = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media) {
      setCurrentTime(media, details.seekTime);
    }
  };

  public addMedia(args: AddMediaArgs): HTMLMediaElement {
    const {message, autoload, clean, doc: docOverride, slot, middleware} = args;
    const {peerId, mid} = message;
    const storageKey = mid + (slot ?? 0);

    const isScheduled = !!message.pFlags.is_scheduled;
    const s = isScheduled ? this.scheduled : this.media;
    const doc = docOverride ?? (getMediaFromMessage(message, true) as Document.document);
    let media = this.getMedia(peerId, storageKey, isScheduled);
    if(media) {
      const details = this.mediaDetails.get(media);
      const editDate = message.edit_date || 0;
      const knownEditDate = details.message.edit_date || 0;
      // * another file is the message's after an edit (a song replaced by the right one); a copy of the message
      // * from before the edit (a search that was under way) does not bring the old file back. An edit that left the
      // * date as it was (the media edited here, before the server answers; two edits within a second) is told by the
      // * tab's copy of the message, which takes an edit before the chat hears of it
      const isOlderCopy = editDate < knownEditDate ||
        (editDate === knownEditDate && !this.isMessageFile(message, doc, isScheduled));
      if(!doc || details.docId === doc.id || isOlderCopy) {
        // * the latest version of the message it has seen, so that an older copy cannot undo a later edit
        if(editDate > knownEditDate) {
          details.message = message;
        }

        this.bindMediaMiddleware(media, middleware);
        return media;
      }

      this.replaceMedia(media);
    }

    let storage = s.get(message.peerId);
    if(!storage) {
      s.set(message.peerId, storage = new Map());
    }

    storage.set(storageKey, media = document.createElement(doc.type === 'round' || doc.type === 'video' ? 'video' : 'audio'));
    // const source = document.createElement('source');
    // source.type = doc.type === 'voice' && !opusDecodeController.isPlaySupported() ? 'audio/wav' : doc.mime_type;

    if(doc.type === 'round') {
      media.setAttribute('playsinline', 'true');
      // media.muted = true;
    }

    const details: MediaDetails = {
      peerId,
      mid,
      storageKey,
      docId: doc.id,
      doc,
      message,
      clean,
      isScheduled: message.pFlags.is_scheduled
    };

    this.mediaDetails.set(media, details);
    this.bindMediaMiddleware(media, middleware);

    // media.autoplay = true;
    media.volume = 1;
    // media.append(source);

    this.container.append(media);

    media.addEventListener('play', this.onPlay);
    media.addEventListener('pause', this.onPause);
    media.addEventListener('ended', this.onEnded);

    // * listened once it plays: a seek of a paused one (a link to a moment of it, the progress bar) fires a
    // * `timeupdate` too, with nothing played
    if(doc.type !== 'audio' && message?.pFlags.media_unread && message.fromId !== rootScope.myId) {
      media.addEventListener('playing', () => {
        this.managers.appMessagesManager.readMessages(peerId, [mid]);
      }, {once: true});
    }

    /* const onError = (e: Event) => {
      //console.log('appMediaPlaybackController: video onError', e);

      if(this.nextMid === mid) {
        this.loadSiblingsMedia(peerId, doc.type as MediaType, mid).then(() => {
          if(this.nextMid && storage[this.nextMid]) {
            storage[this.nextMid].play();
          }
        });
      }
    };

    media.addEventListener('error', onError); */

    const deferred = deferredPromise<void>();
    if(autoload) {
      deferred.resolve();
    } else {
      const w = message.pFlags.is_scheduled ? this.waitingScheduledMediaForLoad : this.waitingMediaForLoad;
      let waitingStorage = w.get(peerId);
      if(!waitingStorage) {
        w.set(peerId, waitingStorage = new Map());
      }

      waitingStorage.set(storageKey, deferred);
      details.load = deferred;
    }

    deferred.then(() => {
      // media.autoplay = true;
      // console.log('will set media url:', media, doc, doc.type, doc.url);

      if(doc.supportsStreaming || (apiManagerProxy.getCacheContext(doc)).url) {
        this.onMediaDocumentLoad(media);
      } else {
        let set = this.waitingDocumentsForLoad[doc.id];
        if(!set) {
          set = this.waitingDocumentsForLoad[doc.id] = new Set();
        }

        set.add(media);
        appDownloadManager.downloadMediaURL({media: doc});
      }
    }/* , onError */);

    return media;
  }

  public getMedia(peerId: PeerId, mid: number, isScheduled?: boolean) {
    const s = (isScheduled ? this.scheduled : this.media).get(peerId);
    return s?.get(mid);
  }

  private onMediaDocumentLoad = async(media: HTMLMediaElement) => {
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    const doc = await this.managers.appDocsManager.getDoc(details.docId);
    if(this.mediaDetails.get(media) !== details) {
      return;
    }
    if(doc.type === 'audio' && doc.supportsStreaming && SHOULD_USE_SAFARI_FIX) {
      this.handleSafariStreamable(media);
    }

    // setTimeout(() => {
    const cacheContext = apiManagerProxy.getCacheContext(doc);
    // * playback needs the blob URL alive for seeks/loops — pin it until the
    // * media element is removed
    details.unpin?.();
    details.unpin = pinObjectURL(cacheContext.url);
    media.src = cacheContext.url;

    if(this.playingMedia === media) {
      media.playbackRate = this.playbackRate;

      if(doc.type === 'audio') {
        media.loop = this.loop;
      }
    }
    // }, doc.supportsStreaming ? 500e3 : 0);

    const set = this.waitingDocumentsForLoad[doc.id];
    if(set) {
      set.delete(media);

      if(!set.size) {
        delete this.waitingDocumentsForLoad[doc.id];
      }
    }
  };

  private bindMediaMiddleware(media: HTMLMediaElement, middleware?: Middleware) {
    if(!middleware) {
      return;
    }

    const details = this.mediaDetails.get(media);
    const consumers = details.consumers ??= new Set();
    if(consumers.has(middleware)) {
      return;
    }

    consumers.add(middleware);
    details.clean = false;
    middleware.onClean(() => {
      if(this.mediaDetails.get(media) !== details) {
        return;
      }

      consumers.delete(middleware);
      if(consumers.size) {
        return;
      }

      this.releaseMedia(media);
    });
  }

  // * whether the tab's copy of the message holds this file
  private isMessageFile(message: Message.message, doc: Document.document, isScheduled: boolean) {
    const current = this.getMirroredMessage(message.peerId, message.mid, message, isScheduled);
    return (getMediaFromMessage(current, true) as Document.document)?.id === doc.id;
  }

  /**
   * The tab's copy of a message by its id, in the store of `like`: a welcome message's ids are its store's own, as a
   * scheduled one's, and the history's message of the same id is another one
   */
  private getMirroredMessage(peerId: PeerId, mid: number, like: Message.message, isScheduled?: boolean) {
    if(like && getMessageChatType(like, isScheduled) === ChatType.Welcome) {
      return apiManagerProxy.getMessageFromStorage(`${peerId}_welcome`, mid) as Message.message;
    }

    return apiManagerProxy.getMessageByPeerOrScheduled(peerId, mid, isScheduled) as Message.message;
  }

  // * nothing holds it any more: it goes, or once it stops if it plays - or is about to: asked to play (a list went on to
  // * it), it is the playing one only once the browser says so
  private releaseMedia(media: HTMLMediaElement) {
    if(media === this.playingMedia || !media.paused) {
      this.mediaDetails.get(media).clean = true;
    } else {
      this.removeMedia(media);
    }
  }

  /**
   * A row handed a track it did not ask for (the one playing, `globalMedia`) holds it like the rows that asked for theirs
   */
  public holdMedia(media: HTMLMediaElement, middleware: Middleware) {
    if(this.mediaDetails.has(media)) {
      this.bindMediaMiddleware(media, middleware);
    }
  }

  private removeMedia(media: HTMLMediaElement) {
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    clearMediaElementSource(media);
    details.unpin?.();
    details.unpin = undefined;
    if(!details.replaced) {
      this.forgetStorageKey(details);
    }

    this.waitingDocumentsForLoad[details.docId]?.delete(media);
    media.remove();
    this.mediaDetails.delete(media);
  }

  /**
   * An edit put another file in the message: the old file's track is no longer the message's and gives its place
   * up to the new one's. The rows still showing it (the old bubble until it goes, a list of shared music) keep it
   * until they go.
   */
  private replaceMedia(media: HTMLMediaElement) {
    const details = this.mediaDetails.get(media);
    this.forgetStorageKey(details);
    details.replaced = true;
    if(!details.consumers?.size) {
      this.releaseMedia(media);
    }
  }

  private forgetStorageKey(details: MediaDetails) {
    const storage = (details.isScheduled ? this.scheduled : this.media).get(details.peerId);
    storage?.delete(details.storageKey);
    if(!storage?.size) {
      (details.isScheduled ? this.scheduled : this.media).delete(details.peerId);
    }
    const waiting = (details.isScheduled ?
      this.waitingScheduledMediaForLoad :
      this.waitingMediaForLoad).get(details.peerId);
    waiting?.delete(details.storageKey);
    if(!waiting?.size) {
      (details.isScheduled ?
        this.waitingScheduledMediaForLoad :
        this.waitingMediaForLoad).delete(details.peerId);
    }
  }

  // safari подгрузит последний чанк и песня включится,
  // при этом этот чанк нельзя руками отдать из SW, потому что браузер тогда теряется
  private handleSafariStreamable(media: HTMLMediaElement) {
    media.addEventListener('play', () => {
      /* if(media.readyState === 4) { // https://developer.mozilla.org/ru/docs/Web/API/XMLHttpRequest/readyState
        return;
      } */

      // media.volume = 0;
      const currentTime = media.currentTime;
      // this.setSafariBuffering(media, true);

      media.addEventListener('progress', () => {
        setCurrentTime(media, media.duration - 1);

        media.addEventListener('progress', () => {
          setCurrentTime(media, currentTime);
          // media.volume = 1;
          // this.setSafariBuffering(media, false);

          if(!media.paused) {
            safePlay(media);
          }
        }, {once: true});
      }, {once: true});
    }/* , {once: true} */);
  }

  /**
   * `media`: the track of the row that asks. One an edit replaced has given the message's key up to the new file's,
   * and the row still showing it loads that one, the file it shows.
   */
  public resolveWaitingForLoadMedia(peerId: PeerId, mid: number, isScheduled?: boolean, slot?: number, media?: HTMLMediaElement) {
    const details = media && this.mediaDetails.get(media);
    if(details?.replaced) {
      details.load?.resolve();
      return;
    }

    const w = isScheduled ? this.waitingScheduledMediaForLoad : this.waitingMediaForLoad;
    const storage = w.get(peerId);
    if(!storage) {
      return;
    }

    const storageKey = mid + (slot ?? 0);
    const promise = storage.get(storageKey);
    if(promise) {
      promise.resolve();
      storage.delete(storageKey);

      if(!storage.size) {
        w.delete(peerId);
      }
    }
  }

  /**
   * Only for audio
   */
  public isSafariBuffering(media: HTMLMediaElement) {
    // @ts-ignore
    return !!media.safariBuffering;
  }

  private setSafariBuffering(media: HTMLMediaElement, value: boolean) {
    // @ts-ignore
    media.safariBuffering = value;
  }

  private async setNewMediadata(message: Message.message, playingMedia = this.playingMedia) {
    const managers = bindManagersToSession(this.managers);
    if(getAppWindow().document.pictureInPictureElement) {
      return;
    }

    await onMediaLoad(playingMedia, undefined, false); // have to wait for load, otherwise on macOS won't set

    const doc = getMediaFromMessage(message, true) as MyDocument;
    if(!doc) return; // live

    const artwork: MediaImage[] = [];

    const isVoice = doc.type === 'voice' || doc.type === 'round';
    let title = '', artist = '';

    if(doc.thumbs?.length) {
      const size = doc.thumbs[doc.thumbs.length - 1];
      if(!(size as PhotoSize.photoStrippedSize).bytes) {
        const cacheContext = apiManagerProxy.getCacheContext(doc, size.type);

        if(cacheContext.url) {
          artwork.push({
            src: cacheContext.url,
            sizes: `${(size as PhotoSize.photoSize).w}x${(size as PhotoSize.photoSize).h}`,
            type: 'image/jpeg'
          });
        } else {
          const download = appDownloadManager.downloadMediaURL({media: doc, thumb: size});
          download.then(() => {
            if(this.playingMedia !== playingMedia || !cacheContext.url) {
              return;
            }

            this.setNewMediadata(message);
          });
        }
      }
    } else if(isVoice) {
      const peerId = message.fromId || message.peerId;
      const peerPhoto = await managers.appPeersManager.getPeerPhoto(peerId);
      if(peerPhoto) {
        // const result = this.managers.appAvatarsManager.loadAvatar(peerId, peerPhoto, 'photo_small');
        // if(result.cached) {
        //   const url = await result.loadPromise;
        //   artwork.push({
        //     src: url,
        //     sizes: '160x160',
        //     type: 'image/jpeg'
        //   });
        // } else {
        //   result.loadPromise.then((url) => {
        //     if(this.playingMedia !== playingMedia || !url) {
        //       return;
        //     }

        //     this.setNewMediadata(message);
        //   });
        // }
      }

      title = await getPeerTitle({peerId, plainText: true, onlyFirstName: false});
      artist = I18n.format(doc.type === 'voice' ? 'AttachAudio' : 'AttachRound', true);
    }

    if(!isVoice) {
      const titles = getAudioTitles(doc);
      title = titles?.title;
      artist = titles?.performer;
    }

    if(!artwork.length) {
      if(IS_APPLE) {
        if(IS_TOUCH_SUPPORTED) {
          artwork.push({
            src: `assets/img/apple-touch-icon-precomposed.png`,
            sizes: '180x180',
            type: 'image/png'
          });
        } else {
          artwork.push({
            src: `assets/img/apple-touch-icon.png`,
            sizes: '180x180',
            type: 'image/png'
          });
        }
      } else {
        [72, 96, 144, 192, 256, 384, 512].forEach((size) => {
          const sizes = `${size}x${size}`;
          artwork.push({
            src: `assets/img/android-chrome-${sizes}.png`,
            sizes,
            type: 'image/png'
          });
        });
      }
    }

    // * the track went while its sender was read (another track, an account switch that stopped it): the
    // * OS media panel is not given the name of what no longer plays
    if(this.playingMedia !== playingMedia) {
      return;
    }

    const metadata = new MediaMetadata({
      title,
      artist,
      artwork
    });

    this.setMediaMetadata(metadata);
  }

  public setCurrentMediadata() {
    const {playingMedia} = this;
    if(!playingMedia) return;
    const message = this.getMessageByMedia(playingMedia);
    this.setNewMediadata(message, playingMedia);
  }

  private getMessageByMedia(media: HTMLMediaElement): Message.message {
    const details = this.mediaDetails.get(media);
    return details?.message;
    // const {peerId, mid} = details;
    // const message = details.isScheduled ?
    //   this.managers.appMessagesManager.getScheduledMessageByPeer(peerId, mid) :
    //   this.managers.appMessagesManager.getMessageByPeer(peerId, mid);
    // return message;
  }

  public getPlayingDetails() {
    const {playingMedia} = this;
    if(!playingMedia) {
      return;
    }

    const message = this.getMessageByMedia(playingMedia);
    if(!message) {
      return;
    }

    const details = this.mediaDetails.get(playingMedia);

    return {
      doc: details?.doc || getMediaFromMessage(message, true) as MyDocument,
      message,
      media: playingMedia,
      isSavedMusic: Boolean(message.pFlags.fakeForSavedMusic),
      /**
       * The message was built only to render a row (the music picker's preview list) and lives
       * nowhere else — there is no chat message behind it to open.
       */
      isLocal: Boolean(message.pFlags.local),
      /**
       * True when the media was added with a non-zero `slot` (e.g. poll
       * description / explanation audio). Such media is played in isolation:
       * its list loader is empty, so next/previous navigation and looping
       * are not meaningful.
       */
      isSlotted: !!details && details.storageKey !== details.mid,
      playbackParams: this.getPlaybackParams()
    };
  }

  private onPlay = (e?: Event) => {
    const media = e.target as HTMLMediaElement;
    const details = this.mediaDetails.get(media);
    const {peerId, mid} = details;

    // console.log('appMediaPlaybackController: video playing', this.currentPeerId, this.playingMedia, media);

    const pip = this.pip;
    if(pip) {
      pip.pause();
    }

    const message = this.getMessageByMedia(media);

    const previousMedia = this.playingMedia;
    if(previousMedia !== media) {
      this.stop();
      this.setMedia(media, message);

      const verify = (element: MediaItem) => element.mid === mid && element.peerId === peerId;
      const listLoader = this.listLoader;
      const current = listLoader.current;
      if(!current || !verify(current)) {
        let jumpLength: number;

        for(const withOtherSide of [false, true]) {
          const previous = listLoader.getPrevious(withOtherSide);

          let idx = previous.findIndex(verify);
          if(idx !== -1) {
            jumpLength = -(previous.length - idx);
          } else {
            const next = listLoader.getNext(withOtherSide);
            idx = next.findIndex(verify);
            if(idx !== -1) {
              jumpLength = idx + 1;
            }
          }

          if(jumpLength !== undefined) {
            break;
          }
        }

        if(jumpLength) {
          this.go(jumpLength, false);
        } else if(!listLoader.repositionTo?.(mid, peerId)) {
          this.setTargets({peerId, mid});
        }
      }
    }

    // audio_pause не успеет сработать без таймаута
    setTimeout(() => {
      if(this.playingMedia !== media) {
        return;
      }

      this.dispatchEvent('play', this.getPlayingDetails());
      this.pauseMediaInOtherTabs();
    }, 0);
  };

  private onPause = (e?: Event) => {
    /* const target = e.target as HTMLMediaElement;
    if(!isInDOM(target)) {
      this.container.append(target);
      target.play();
      return;
    } */

    // if(this.pip) {
    //   this.pip.play();
    // }

    this.dispatchEvent('pause');
  };

  private onEnded = (e?: Event) => {
    if(e && !e.isTrusted) {
      return;
    }

    this.onPause(e);

    // console.log('on media end');

    const listLoader = this.listLoader;
    if(
      this.lockedSwitchers ||
      (!this.round && listLoader.current && !listLoader.getNext(false).length) ||
      !listLoader.getNext(true).length ||
      !this.next()
    ) {
      this.stop();
      this.dispatchEvent('stop');
    }
  };

  public pauseMediaInOtherTabs() {
    this.skipMediaPlayEvent = true;
    rootScope.dispatchEvent('media_play');
  }

  // public get pip() {
  //   return document.pictureInPictureElement as HTMLVideoElement;
  // }

  public toggle(play?: boolean, media = this.playingMedia) {
    if(!media) {
      return false;
    }

    if(play === undefined) {
      play = media.paused;
    }

    if(media.paused !== play) {
      return false;
    }

    if(play) {
      safePlay(media);
    } else {
      media.pause();
    }

    return true;
  }

  public getPlayingMedia() {
    return this.playingMedia;
  }

  /**
   * Slider value for the global-only selector (pinned audio plate) bound to whatever is
   * playing: voice shows `volume + boost` (its 0–200% range), everything else the shared
   * master `volume`.
   */
  public getGlobalSliderVolume() {
    return this.getVolumeForType(this.playingMediaType);
  }

  /**
   * Apply a global-only selector value. For voice the 0–100% part sets the shared master
   * (common with video/music) and the 100–200% part sets the voice-only boost, so the
   * boost stays out of `volume`. For everything else it just sets the shared master.
   */
  public setGlobalSliderVolume(value: number) {
    if(this.playingMediaType === 'voice') {
      this.boost = Math.max(value - 1, 0);
      this.volume = Math.min(value, 1);
    } else {
      this.volume = value;
    }
  }

  public play = () => {
    return this.toggle(true);
  };

  public pause = () => {
    return this.toggle(false);
  };

  public stop = (media = this.playingMedia, force?: boolean) => {
    if(!media) {
      return false;
    }

    if(!media.paused) {
      media.pause();
    }

    setCurrentTime(media, 0);
    simulateEvent(media, 'ended'); // ! important, will be used to hide controls for audio element

    if(media === this.playingMedia) {
      const details = this.mediaDetails.get(media);
      if(details?.clean) {
        this.removeMedia(media);
      }

      this.playingMedia = undefined;
      this.playingMediaType = undefined;
    }

    if(force) {
      this.dispatchEvent('stop');
    }

    return true;
  };

  /**
   * The tab moves to another account: the playback stops, and none of the previous account's media
   * may answer for a message of the new one - the ids of a private chat's messages repeat across accounts.
   */
  public resetForAccountSwitch() {
    this.stop(undefined, true);
    for(const media of [...this.mediaDetails.keys()]) {
      this.removeMedia(media);
    }

    // * it listens to the history it plays from - the previous account's
    this.listLoader?.cleanup();
    this.listLoader =
      this.searchContext =
      this.willBePlayedMedia =
      undefined;

    // * the OS media panel goes on naming the last track and its sender otherwise, its artwork pinned
    if(navigator.mediaSession) {
      this.setMediaMetadata(null);
    }
  }

  public playItem = (item: MediaItem) => {
    const {peerId, mid} = item;
    const isScheduled = this.searchContext.isScheduled;
    const media = this.getMedia(peerId, mid, isScheduled) || this.addMediaOfItem(item, isScheduled);
    if(!media) { // * nothing left to play there: the list ends
      this.stop(undefined, true);
      return;
    }

    /* if(isSafari) {
      media.autoplay = true;
    } */

    safePlay(media);

    setTimeout(() => {
      // * the track it plays: an edit may have given the message's key to another file meanwhile
      this.resolveWaitingForLoadMedia(peerId, mid, isScheduled, undefined, media);
    }, 0);
  };

  /**
   * A row lets go of its track as it goes (its chat closed, its bubble scrolled out of the chat), while the
   * list opened from it still goes on to that track: it is made again from its message, and let go of again
   * once it stops, unless a row has taken it meanwhile.
   */
  private addMediaOfItem({peerId, mid}: MediaItem, isScheduled?: boolean) {
    // * a list's tracks are of the store of the one it goes on from (the rows of one chat)
    const message = this.listLoader?.getMessage?.({peerId, mid}) ??
      this.getMirroredMessage(peerId, mid, this.getMessageByMedia(this.playingMedia), isScheduled);
    // * what a list plays; an edit may have put a photo or a file there since
    const doc = getMediaFromMessage(message, true) as MyDocument;
    if(doc?._ !== 'document' || !isPlayableDocument(doc)) {
      return;
    }

    return this.addMedia({message, doc, autoload: false, clean: true});
  }

  public go = (length: number, dispatchJump?: boolean) => {
    const listLoader = this.listLoader;
    if(this.lockedSwitchers || !listLoader) {
      return;
    }

    if(this.playingMediaType === 'audio') {
      return listLoader.goRound(length, dispatchJump);
    } else {
      return listLoader.go(length, dispatchJump);
    }
  };

  private bindBrowserCallback(cb: (video: HTMLVideoElement, details: MediaSessionActionDetails) => void) {
    const handler: MediaSessionActionHandler = (details) => {
      cb(this.pip, details);
    };

    return handler;
  }

  public browserPlay = this.bindBrowserCallback((video) => this.toggle(true, video));
  public browserPause = this.bindBrowserCallback((video) => this.toggle(false, video));
  public browserStop = this.bindBrowserCallback((video) => this.stop(video));
  public browserSeekBackward = this.bindBrowserCallback((video, details) => this.seekBackward(details, video));
  public browserSeekForward = this.bindBrowserCallback((video, details) => this.seekForward(details, video));
  public browserSeekTo = this.bindBrowserCallback((video, details) => this.seekTo(details, video));
  public browserNext = this.bindBrowserCallback((video) => video || this.next());
  public browserPrevious = this.bindBrowserCallback((video) => video ? this.seekToStart(video) : this.previous());

  public next = () => {
    return this.go(1);
  };

  public previous = () => {
    if(this.seekToStart(this.playingMedia)) {
      return;
    }

    return this.go(-1);
  };

  public seekToStart(media: HTMLMediaElement) {
    if(media?.currentTime > 5) {
      setCurrentTime(media, 0);
      this.toggle(true, media);
      return true;
    }

    return false;
  }

  public willBePlayed(media: HTMLMediaElement) {
    this.willBePlayedMedia = media;
  }

  public getListLoaderFactory() {
    return this.listLoaderFactory;
  }

  public setSearchContext(context: MediaSearchContext) {
    if(deepEqual(this.searchContext, context)) {
      return false;
    }

    this.searchContext = copy(context); // {_: type === 'audio' ? 'inputMessagesFilterMusic' : 'inputMessagesFilterRoundVoice'}
    return true;
  }

  public getSearchContext() {
    return this.searchContext;
  }

  private static defaultLoaderFactory: MediaListLoaderFactory = (options: MediaListLoaderOptions) => new SearchListLoader(options);

  public setTargets(
    current: MediaItem,
    prev?: MediaItem[],
    next?: MediaItem[],
    loaderFactory: MediaListLoaderFactory = AppMediaPlaybackController.defaultLoaderFactory
  ) {
    let listLoader = this.listLoader;
    if(!listLoader || this.listLoaderFactory !== loaderFactory) {
      listLoader?.cleanup();

      listLoader = this.listLoader = loaderFactory({
        loadCount: 10,
        loadWhenLeft: 5,
        processItem: (message: Message.message) => {
          this.addMedia({message, autoload: false});
          return {peerId: message.peerId, mid: message.mid};
        },
        onJump: (item, older) => {
          this.playItem(item);
        },
        onEmptied: () => {
          this.dispatchEvent('stop');
          this.stop();
        }
      });
      this.listLoaderFactory = loaderFactory;
    } else {
      listLoader.reset();
    }


    if(listLoader instanceof SearchListLoader) {
      const reverse = this.searchContext.folderId !== undefined ? false : true;
      listLoader.setSearchContext(this.searchContext);
      if(prev) {
        listLoader.setTargets(prev, next, reverse);
      } else {
        listLoader.reverse = reverse;
      }
    }

    listLoader.setCurrent(current);

    listLoader.load(true);
    listLoader.load(false);
  }

  private getPlaybackMediaTypeFromMessage(message: Message.message) {
    const doc = getMediaFromMessage(message, true) as MyDocument;
    let mediaType: PlaybackMediaType = 'audio';
    if(doc?.type) {
      if(doc.type === 'voice' || doc.type === 'round') {
        mediaType = 'voice';
      } else if(doc.type === 'video') {
        mediaType = 'video';
      }
    }

    return mediaType;
  }

  public setMedia(media: HTMLMediaElement, message: Message.message, standalone?: boolean) {
    const mediaType = this.getPlaybackMediaTypeFromMessage(message);

    this._playbackRate = this.playbackRates[mediaType];

    this.playingMedia = media;
    this.playingMediaType = mediaType;
    if(!standalone) {
      this.applyVolumeToMedia(this.playingMedia, this.getVolumeForType(mediaType), this.muted, mediaType);
      this.playingMedia.playbackRate = this.playbackRate;
      if(mediaType === 'audio') {
        this.playingMedia.loop = this.loop;
      }
    }

    if('mediaSession' in navigator) {
      this.setNewMediadata(message);
    }
  }

  public setSingleMedia({
    media,
    message,
    standalone
  }: {
    media?: HTMLMediaElement,
    message?: Message.message,
    standalone?: boolean
  } = {}) {
    const playingMedia = this.playingMedia;

    const wasPlaying = this.pause();

    let onPlay: () => void;
    if(media) {
      onPlay = () => {
        const pip = this.pip;
        if(pip) {
          pip.pause();
        }

        this.pauseMediaInOtherTabs();
      };

      if(!media.paused) {
        onPlay();
      }

      media.addEventListener('play', onPlay);
    } else { // maybe it's voice recording
      this.pauseMediaInOtherTabs();
    }

    this.willBePlayed(undefined);
    if(media) this.setMedia(media, message, standalone);
    else this.playingMedia = undefined;
    this.toggleSwitchers(false);

    this.dispatchEvent('singleMedia', media);

    return (playPaused = wasPlaying) => {
      this.toggleSwitchers(true);

      if(playingMedia) {
        if(this.mediaDetails.get(playingMedia)) {
          this.setMedia(playingMedia, this.getMessageByMedia(playingMedia));
        } else if(wasPlaying) {
          this.next() || this.previous();
        } else if(this.playingMedia === media) {
          // a paused track that is gone does not start another one, and leaves no pinned player to show
          // (unless another track has taken over meanwhile)
          this.dispatchEvent('stop');
        }
      }

      // If it's still not cleaned
      if(this.playingMedia === media) {
        this.playingMedia = undefined;
        this.playingMediaType = undefined;
      }

      if(media) {
        media.removeEventListener('play', onPlay);
      }

      // I don't remember what it was for
      // if(media && this.playingMedia === media) {
      //   this.stop();
      // }

      if(playPaused) {
        this.play();
      }
    };
  }

  public toggleSwitchers(enabled: boolean) {
    this.lockedSwitchers = !enabled;
  }

  public setPictureInPicture(video: HTMLVideoElement) {
    this.pip = video;

    // let wasPlaying = this.pause();

    const listenerSetter = new ListenerSetter();
    listenerSetter.add(video)('leavepictureinpicture', () => {
      if(this.pip !== video) {
        return;
      }

      this.pip = undefined;
      // if(wasPlaying) {
      //   this.play();
      // }

      listenerSetter.removeAll();
    }, {once: true});

    listenerSetter.add(video)('play', (e) => {
      if(this.playingMedia !== video) {
        this.pause();
      }

      this.pauseMediaInOtherTabs();
      // if(this.pause()) {
      //   listenerSetter.add(video)('pause', () => {
      //     this.play();
      //   }, {once: true});
      // }
    });
  }
}

// made once: a hot update keeps it and moves it onto the edited class (see @helpers/hotRegistry)
const appMediaPlaybackController = new AppMediaPlaybackController();
MOUNT_CLASS_TO.appMediaPlaybackController = appMediaPlaybackController;
export default appMediaPlaybackController;

if(import.meta.hot) import.meta.hot.accept();
