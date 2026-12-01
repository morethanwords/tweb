import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {IS_APPLE_MOBILE, IS_MOBILE} from '@environment/userAgent';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import cancelEvent from '@helpers/dom/cancelEvent';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import ListenerSetter, {Listener} from '@helpers/listenerSetter';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import ControlsHover from '@helpers/dom/controlsHover';
import {addFullScreenListener, cancelFullScreen, getFullScreenElement, isFullScreen, requestFullScreen} from '@helpers/dom/fullScreen';
import {isClientPipOpen} from '@components/clientPip';
import {toastNew} from '@components/toast';
import toHHMMSS from '@helpers/string/toHHMMSS';
import getKnownDuration from '@helpers/getKnownDuration';
import MediaProgressLine from '@components/mediaProgressLine';
import VolumeSelector from '@components/volumeSelector';
import debounce from '@helpers/schedulers/debounce';
import overlayCounter from '@helpers/overlayCounter';
import contextMenuController from '@helpers/contextMenuController';
import Modes from '@config/modes';
import onMediaLoad from '@helpers/onMediaLoad';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import playOrPlayMuted from '@helpers/dom/playOrPlayMuted';
import ButtonIcon from '@components/buttonIcon';
import Button from '@components/button';
import Icon from '@components/icon';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import {i18n} from '@lib/langPack';
import iconButtonLabel from '@helpers/dom/iconButtonLabel';
import {numberThousandSplitterForWatching} from '@helpers/number/numberThousandSplitter';
import createCanvasStream from '@helpers/canvas/createCanvasStream';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import {stopStreamTracks} from '@lib/calls/helpers/stopTrack';
import simulateEvent from '@helpers/dom/dispatchEvent';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {VideoTimestamp} from '@components/mediaViewer/base';
import apiManagerProxy from '@lib/apiManagerProxy';
import keepLeftToRight from '@helpers/dom/keepLeftToRight';
import {Accessor, createSignal, Setter} from 'solid-js';

import {createQualityLevelsSwitchButton} from './qualityLevelsSwitchButton';
import {createPlaybackRateButton} from './playbackRateButton';
import {createSpeedDragHandler} from './speedDragHandler';
import {createPreview} from './preview';


export default class VideoPlayer extends ControlsHover {
  public video: HTMLVideoElement;
  protected wrapper: HTMLElement;
  protected progress: MediaProgressLine;
  protected skin: 'default';
  protected live: boolean;

  protected listenerSetter: ListenerSetter;

  protected playbackRateButton: ReturnType<typeof createPlaybackRateButton>;
  protected speedDragHandler: ReturnType<typeof createSpeedDragHandler>;
  protected qualityLevelsButton: ReturnType<typeof createQualityLevelsSwitchButton>;
  protected preview: ReturnType<typeof createPreview>;

  protected pipButton: HTMLElement;
  protected liveMenuButton: HTMLElement;
  protected toggles: HTMLElement[];
  protected mainToggle: HTMLElement;
  protected controls: HTMLElement;
  protected gradient: HTMLElement;
  public liveEl: HTMLElement;

  /* protected videoParent: HTMLElement;
  protected videoWhichChild: number; */

  protected onMenuToggle?: (open: boolean) => void;
  // Fired while the seek-bar time preview (.media-progress-line__current-time-info)
  // is shown/hidden, so the host can hide chrome that would stack with it (caption).
  protected onTimePreviewToggle?: (visible: boolean) => void;
  protected onPip?: (pip: boolean) => void;
  protected onPipClose?: () => void;
  protected onVolumeChange: VolumeSelector['onVolumeChange'];
  protected onFullScreen: (active: boolean) => void;
  protected onFullScreenToPip: () => void;

  protected canPause: boolean;
  protected canSeek: boolean;

  protected _inPip = false;

  protected _width: number;
  protected _height: number;

  protected emptyPipVideo: HTMLVideoElement;
  protected debouncedPip: (pip: boolean) => void;
  protected debouncePipTime: number;
  public emptyPipVideoSource: CanvasImageSource;

  protected listenKeyboardEvents: 'always' | 'fullscreen';
  protected hadContainer: boolean;
  protected useGlobalVolume: VolumeSelector['useGlobalVolume'];
  public volumeSelector: VolumeSelector;
  protected isPlaying: boolean;
  protected shouldEnableSoundOnClick: () => boolean;

  protected previewParams: Parameters<typeof createPreview>[0];
  protected previewVisible: Accessor<boolean>;
  protected previewSetVisible: Setter<boolean>;
  protected previewTime: Accessor<number>;
  protected previewSetTime: Setter<number>;

  constructor({
    video,
    container,
    play = false,
    streamable = false,
    duration,
    live,
    width,
    height,
    videoTimestamps,
    onMenuToggle,
    onTimePreviewToggle,
    onPip,
    onPipClose,
    listenKeyboardEvents,
    useGlobalVolume,
    onVolumeChange,
    onFullScreen,
    onFullScreenToPip,
    shouldEnableSoundOnClick,
    storyboard
  }: {
    video: HTMLVideoElement,
    container?: HTMLElement,
    play?: boolean,
    streamable?: boolean,
    duration?: number,
    live?: boolean,
    width?: number,
    height?: number,
    videoTimestamps?: VideoTimestamp[],
    onMenuToggle?: VideoPlayer['onMenuToggle'],
    onTimePreviewToggle?: VideoPlayer['onTimePreviewToggle'],
    onPip?: VideoPlayer['onPip'],
    onPipClose?: VideoPlayer['onPipClose'],
    listenKeyboardEvents?: VideoPlayer['listenKeyboardEvents'],
    useGlobalVolume?: VolumeSelector['useGlobalVolume'],
    onVolumeChange?: VideoPlayer['onVolumeChange'],
    onFullScreen?: (active: boolean) => void,
    onFullScreenToPip?: VideoPlayer['onFullScreenToPip'],
    shouldEnableSoundOnClick?: VideoPlayer['shouldEnableSoundOnClick'],
    storyboard?: Parameters<typeof createPreview>[0]['storyboard']
  }) {
    super();

    this.video = video;
    this.video.classList.add('ckin__video');
    this.wrapper = container ?? document.createElement('div');
    this.wrapper.classList.add('ckin__player');
    this.live = live;
    this.canPause = !live;
    this.canSeek = !live;
    this._width = width;
    this._height = height;

    this.onMenuToggle = onMenuToggle;
    this.onTimePreviewToggle = onTimePreviewToggle;
    this.onPip = onPip;
    this.onPipClose = onPipClose;
    this.onVolumeChange = onVolumeChange;
    this.onFullScreen = onFullScreen;
    this.onFullScreenToPip = onFullScreenToPip;

    this.listenKeyboardEvents = listenKeyboardEvents;
    this.hadContainer = !!container;
    this.useGlobalVolume = useGlobalVolume;
    this.shouldEnableSoundOnClick = shouldEnableSoundOnClick;

    if(storyboard) {
      [this.previewVisible, this.previewSetVisible] = createSignal(false);
      [this.previewTime, this.previewSetTime] = createSignal(0);
      this.previewParams = {
        storyboard,
        visible: this.previewVisible,
        time: this.previewTime
      };
    }

    this.video.playbackRate = appMediaPlaybackController.playbackRate;

    this.listenerSetter = new ListenerSetter();

    this.setup({
      element: this.wrapper,
      listenerSetter: this.listenerSetter,
      canHideControls: () => {
        if(this.video.paused) return false;
        if(this.playbackRateButton?.controls.isMenuOpen()) return false;
        if(this.qualityLevelsButton?.controls.isMenuOpen()) return false;

        return true;
      },
      canShowControls: () => {
        if(this.speedDragHandler?.controls.isChangingSpeed()) return false;
        return true;
      },
      showOnLeaveToClassName: ['media-viewer-caption', 'media-viewer-topbar', 'media-viewer-album-thumbs'],
      ignoreClickClassName: 'ckin__controls'
    });

    if(!this.hadContainer) {
      video.parentNode.insertBefore(this.wrapper, video);
      this.wrapper.appendChild(video);
    }

    this.skin = 'default';

    this.stylePlayer(duration);

    if(this.skin === 'default' && !live) {
      const controls = this.controls = this.wrapper.querySelector('.default__controls.ckin__controls') as HTMLDivElement;
      this.gradient = this.controls.previousElementSibling as HTMLElement;

      if(this.previewParams) {
        this.preview = createPreview(this.previewParams);
      }

      const debouncedToggleControls = debounce((show: boolean) => {
        this.wrapper.classList.toggle('show-time', show);
      }, 200, false, true);

      this.addEventListener('toggleControls', debouncedToggleControls);

      this.progress = new MediaProgressLine({
        videoTimestamps,
        withTime: true,
        appendToTimeElement: this.preview?.element,
        onSeekStart: () => {
          this.wrapper.classList.add('is-seeking');
        },
        onSeekEnd: () => {
          this.wrapper.classList.remove('is-seeking');
        },
        onHover: (value) => {
          if(this.previewParams) {
            this.previewSetTime(value * this.video.duration);
            this.previewSetVisible(true);
          }
          this.onTimePreviewToggle?.(true);
        },
        onPointerOut: () => {
          if(this.previewParams) {
            this.previewSetVisible(false);
          }
          this.onTimePreviewToggle?.(false);
        }
      });
      this.progress.setMedia({
        media: video,
        streamable,
        duration
      });
      controls.prepend(this.progress.container);
    }

    if(play/*  && video.paused */) {
      playOrPlayMuted(video).finally(() => { // due to autoplay, play will not call
        this.setIsPlaying(!this.video.paused);
      });
    } else {
      this.setIsPlaying(!this.video.paused);
    }
  }

  public get width() {
    return this.video.videoWidth || this._width;
  }

  public get height() {
    return this.video.videoHeight || this._height;
  }

  private setIsPlaying(isPlaying: boolean) {
    if(this.isPlaying === isPlaying) {
      return;
    }

    this.isPlaying = isPlaying;

    this.toggleActivity(isPlaying);

    if(this.live && !isPlaying) {
      return;
    }

    this.wrapper.classList.toggle('is-playing', isPlaying);
    // * the icon comes after the button is made: its name comes with it
    const icon: Icon = isPlaying ? 'pause_filled' : 'play_filled';
    const label = iconButtonLabel(icon);
    this.toggles.forEach((toggle) => {
      toggle.replaceChildren(Icon(icon));
      toggle.setAttribute('aria-label', label);
    });
  }

  private stylePlayer(initDuration: number) {
    const {wrapper, video, skin, listenerSetter, live} = this;

    wrapper.classList.add(skin);
    if(live) wrapper.classList.add(`${skin}-live`);

    const html = this.buildControls();
    wrapper.insertAdjacentHTML('beforeend', html);
    // * playback is never mirrored: the controls run left to right in an RTL layout too, the live
    // * stream's included (its viewer count is text in the language's own direction, `dir="auto"`)
    keepLeftToRight(wrapper.querySelector<HTMLElement>(`.${skin}__controls`));
    let timeDuration: HTMLElement;

    const onPlayCallbacks: (() => void)[] = [], onPauseCallbacks: (() => void)[] = [];
    if(skin === 'default') {
      if(this.canPause) {
        const mainToggle = this.mainToggle = Button(`${skin}__button--big toggle`, {noRipple: true, icon: 'play_filled'});
        wrapper.firstElementChild.after(mainToggle);
      }

      const leftControls = wrapper.querySelector('.left-controls') as HTMLElement;
      if(live) {
        this.toggles = [];
      } else {
        const leftToggle = ButtonIcon(` ${skin}__button toggle`, {noRipple: true, ariaLabel: 'Play'});
        leftControls.prepend(leftToggle);
        this.toggles = [leftToggle];
      }

      const rightControls = wrapper.querySelector('.right-controls') as HTMLElement;
      if(!live) {
        this.playbackRateButton = createPlaybackRateButton({skin: this.skin, onMenuToggle: this.onMenuToggle});
      }
      if(!IS_MOBILE && document.pictureInPictureEnabled) {
        this.pipButton = ButtonIcon(`pip ${skin}__button`, {noRipple: true, ariaLabel: 'PictureInPicture'});
      }
      const fullScreenButton = ButtonIcon(` ${skin}__button`, {noRipple: true});

      rightControls.append(...[
        this.playbackRateButton?.element,
        this.createQualityLevelsButton(),
        this.pipButton,
        fullScreenButton
      ].filter(Boolean));

      const timeElapsed = wrapper.querySelector('.ckin__time-elapsed');
      timeDuration = wrapper.querySelector('.ckin__time-duration') as HTMLElement;

      const volumeSelector = this.volumeSelector = new VolumeSelector({
        listenerSetter,
        vertical: false,
        keepLTR: true,
        media: video,
        useGlobalVolume: this.useGlobalVolume,
        onVolumeChange: this.onVolumeChange
      });

      volumeSelector.btn.classList.remove('btn-icon');
      if(timeElapsed) {
        timeElapsed.parentElement.before(volumeSelector.btn);
      } else {
        leftControls.lastElementChild.before(volumeSelector.btn);
      }

      this.toggles.forEach((button) => {
        attachClickEvent(button, () => {
          this.togglePlay();
        }, {listenerSetter: this.listenerSetter});
      });

      if(this.pipButton) {
        attachClickEvent(this.pipButton, this.requestPictureInPicture, {listenerSetter: this.listenerSetter});

        this.debouncePipTime = 20;
        this.debouncedPip = debounce(this._onPip, this.debouncePipTime, false, true);

        this.addPipListeners(video);
      }

      if(!IS_TOUCH_SUPPORTED) {
        if(this.canPause) {
          attachClickEvent(video, () => {
            if(this.checkInteraction() || video.dataset.wasChangingSpeed) {
              return;
            }

            this.togglePlay();
          }, {listenerSetter: this.listenerSetter});
        }

        if(this.listenKeyboardEvents) listenerSetter.add(getAppWindow().document)('keydown', (e: KeyboardEvent) => {
          if(
            overlayCounter.overlaysActive > 1 ||
            // * with the a11y layer a key a focused control or an open menu took is theirs, not the player's
            // * and Space on a focused button is a click, which cancelling the key would eat (the big play button
            // * has no click of its own: its Space is the player's; a link opens with Enter, so its Space is too)
            (Modes.a11y && (e.defaultPrevented || contextMenuController.isOpened() || (
              e.code === 'Space' && e.target !== this.mainToggle &&
              (e.target as HTMLElement).closest?.('button, select, textarea, input:not([type="range"])')
            ))) ||
            getAppWindow().document.pictureInPictureElement === video ||
            (this.listenKeyboardEvents === 'fullscreen' && !this.isFullScreen())
          ) { // forward popup is active, etc
            return;
          }

          const {key, code} = e;
          // * F and M are the player's alone: held with Ctrl, Cmd or Alt they are the app's search (Ctrl/Cmd/Alt+F) or
          // * the system's (the window's full screen and minimizing on a Mac), and Option types a character
          const isAlone = !e.ctrlKey && !e.metaKey && !e.altKey;

          let good = true;
          if(code === 'KeyF' && isAlone) {
            this.toggleFullScreen();
          } else if(code === 'KeyM' && isAlone) {
            appMediaPlaybackController.muted = !appMediaPlaybackController.muted;
          } else if(code === 'Space' && this.canPause) {
            this.togglePlay();
          } else if(e.altKey && (code === 'Equal' || code === 'Minus') && this.canSeek) {
            const add = code === 'Equal' ? 1 : -1;
            this.playbackRateButton.controls.changeRateByAmount(add);
          } else if(wrapper.classList.contains('ckin__fullscreen') && (key === 'ArrowLeft' || key === 'ArrowRight') && this.canSeek) {
            if(key === 'ArrowLeft') appMediaPlaybackController.seekBackward({action: 'seekbackward'});
            else appMediaPlaybackController.seekForward({action: 'seekforward'});
          } else {
            good = false;
          }

          if(good) {
            cancelEvent(e);
            return false;
          }
        });
      }

      if(this.canPause) {
        this.speedDragHandler = createSpeedDragHandler({
          video: this.video,
          onShowSpeed: () => {
            this.hideControls();
          },
          onHideSpeed: () => {
            this.showControls();
          }
        });
        this.wrapper.append(this.speedDragHandler.element);

        listenerSetter.add(video)('contextmenu', (e) => {
          e.preventDefault();
        });
      }

      listenerSetter.add(video)('dblclick', () => {
        if(!IS_TOUCH_SUPPORTED) {
          this.toggleFullScreen();
        }
      });

      attachClickEvent(fullScreenButton, () => {
        this.toggleFullScreen();
      }, {listenerSetter: this.listenerSetter});

      addFullScreenListener(wrapper, () => this._onFullScreen(fullScreenButton), listenerSetter);
      this._onFullScreen(fullScreenButton, true);

      if(timeElapsed) {
        listenerSetter.add(video)('timeupdate', () => {
          if(!video.paused && !this.isPlaying) {
            console.warn('video: fixing missing play event');
            simulateEvent(video, 'play');
          }

          timeElapsed.textContent = toHHMMSS(video.currentTime | 0);
        });
      }

      const onPlay = () => {
        wrapper.classList.add('played');

        if(!IS_TOUCH_SUPPORTED && !live) {
          onPlayCallbacks.push(() => {
            this.hideControls(true);
          });
        }

        indexOfAndSplice(onPlayCallbacks, onPlay);
      };

      if(this.hadContainer) {
        onPlay();
      }

      onPlayCallbacks.push(onPlay);
      onPauseCallbacks.push(() => {
        this.showControls(false);
      });

      listenerSetter.add(appMediaPlaybackController)('playbackParams', () => {
        if(this.video.dataset.startedChangingSpeed) return;
        this.playbackRateButton.controls.setPlayBackRate(appMediaPlaybackController.playbackRate);
      });

      if(live) {
        this.liveEl = i18n('Rtmp.MediaViewer.Live');
        this.liveEl.classList.add('controls-live');
        leftControls.prepend(this.liveEl);
      }
    }

    listenerSetter.add(video)('play', () => {
      this.setIsPlaying(true);
      onPlayCallbacks.forEach((cb) => cb());
    });

    listenerSetter.add(video)('pause', () => {
      this.setIsPlaying(false);
      onPauseCallbacks.forEach((cb) => cb());
    });

    if(timeDuration) {
      // * the message's duration stands in while the video's is unknown (a stream's is Infinity till its metadata)
      const getDuration = () => getKnownDuration(video.duration, initDuration);
      if(getDuration()) {
        timeDuration.textContent = toHHMMSS(Math.round(getDuration()));
      } else {
        onMediaLoad(video).then(() => {
          const duration = getDuration();
          if(duration) timeDuration.textContent = toHHMMSS(Math.round(duration));
        });
      }
    }
  }

  private createQualityLevelsButton() {
    this.qualityLevelsButton = createQualityLevelsSwitchButton({skin: this.skin, video: this.video, onMenuToggle: this.onMenuToggle});

    return this.qualityLevelsButton.element;
  }

  public async loadQualityLevels() {
    this.qualityLevelsButton?.controls.loadQualityLevels();
  }

  protected checkInteraction() {
    if(this.shouldEnableSoundOnClick?.()) {
      this.volumeSelector.setVolume({volume: 1, muted: false});
      return true;
    }

    return false;
  }

  protected _onPip = (pip: boolean) => {
    this._inPip = pip;
    this.wrapper.style.visibility = pip ? 'hidden': '';
    this.onPip?.(pip);
  };

  protected onEnterPictureInPictureLeave = (e: Event) => {
    const onPause = () => {
      clearTimeout(timeout);
      this.onPipClose?.();
    };
    const listener = this.listenerSetter.add(e.target)('pause', onPause, {once: true}) as any as Listener;
    const timeout = setTimeout(() => {
      this.listenerSetter.remove(listener);
    }, this.debouncePipTime);
  };

  protected onEnterPictureInPicture = (e: Event) => {
    this.debouncedPip(true);
    this.listenerSetter.add(e.target)('leavepictureinpicture', this.onEnterPictureInPictureLeave, {once: true});
  };

  protected onLeavePictureInPicture = () => {
    this.debouncedPip(false);
  };

  protected addPipListeners(video: HTMLVideoElement) {
    this.listenerSetter.add(video)('enterpictureinpicture', this.onEnterPictureInPicture);
    this.listenerSetter.add(video)('leavepictureinpicture', this.onLeavePictureInPicture);
  }

  public requestPictureInPicture = async() => {
    if(this.video.duration) {
      if(this.isFullScreen()) {
        this.onFullScreenToPip?.();
      }

      this.video.requestPictureInPicture();
      this.checkInteraction();
      return;
    }

    if(!this.emptyPipVideo) {
      const {width, height} = this;
      this.emptyPipVideo = document.createElement('video');
      this.emptyPipVideo.autoplay = true;
      this.emptyPipVideo.muted = true;
      this.emptyPipVideo.playsInline = true;
      this.emptyPipVideo.style.position = 'absolute';
      this.emptyPipVideo.style.visibility = 'hidden';
      getOverlayRoot().prepend(this.emptyPipVideo);
      this.emptyPipVideo.srcObject = createCanvasStream({width, height, image: this.emptyPipVideoSource});
      this.addPipListeners(this.emptyPipVideo);
    }

    const emptyPipVideo = this.emptyPipVideo;
    const loaded = await onMediaLoad(emptyPipVideo).then(() => true, () => false);
    // * the player went while its stand-in was loading (and the stand-in with it), or it did not load
    if(!loaded || this.emptyPipVideo !== emptyPipVideo) return;
    emptyPipVideo.requestPictureInPicture();

    onMediaLoad(this.video).then(() => {
      if(getAppWindow().document.pictureInPictureElement === this.emptyPipVideo) {
        getAppWindow().document.exitPictureInPicture();
        this.video.requestPictureInPicture();
      }
    });
  };

  protected togglePlay(isPaused = this.video.paused) {
    this.video[isPaused ? 'play' : 'pause']();
  }

  private buildControls() {
    const skin = this.skin;

    if(skin === 'default') {
      const time = this.live ? `
      <span class="left-controls-watching" dir="auto"></span>
      ` : `
      <time class="ckin__time-elapsed">0:00</time>
      <span> / </span>
      <time class="ckin__time-duration">0:00</time>
      `

      return `
      <div class="${skin}__gradient-bottom ckin__controls"></div>
      <div class="${skin}__controls ckin__controls">
        <div class="bottom-controls night">
          <div class="left-controls">
            <div class="ckin__time">
              ${time}
            </div>
          </div>
          <div class="right-controls"></div>
        </div>
      </div>`;
    }
  }

  public cancelFullScreen() {
    if(getFullScreenElement() === this.wrapper) {
      this.toggleFullScreen();
    }
  }

  protected toggleFullScreen() {
    const player = this.wrapper;

    // * https://caniuse.com/#feat=fullscreen
    if(IS_APPLE_MOBILE) {
      const video = this.video as any;
      video.webkitEnterFullscreen();
      video.enterFullscreen();
      return;
    }

    if(!isFullScreen()) {
      /* const videoParent = this.video.parentElement;
      const videoWhichChild = whichChild(this.video);
      const needVideoRemount = videoParent !== player;

      if(needVideoRemount) {
        this.videoParent = videoParent;
        this.videoWhichChild = videoWhichChild;
        player.prepend(this.video);
      } */

      // Fullscreen genuinely can't be entered while the client is popped into a Document PiP window:
      // the Fullscreen API is disabled there by spec, AND Chrome won't carry the click's user-activation
      // from the PiP window over to the tab — so there's no single gesture that can fullscreen the tab's
      // video either. Rather than silently fail (or close PiP with nothing to show for it), tell the user
      // to return to the tab first. Outside PiP this branch is a no-op.
      if(isClientPipOpen()) {
        toastNew({langPackKey: 'ClientPip.FullscreenHint'});
        return;
      }

      requestFullScreen(player);
      this.checkInteraction();
    } else {
      /* if(this.videoParent) {
        const {videoWhichChild, videoParent} = this;
        if(!videoWhichChild) {
          videoParent.prepend(this.video);
        } else {
          videoParent.insertBefore(this.video, videoParent.children[videoWhichChild]);
        }

        this.videoParent = null;
        this.videoWhichChild = -1;
      } */

      cancelFullScreen();
    }
  }

  private toggleActivity(active: boolean) {
    apiManagerProxy.invokeVoid('toggleUninteruptableActivity', {
      activity: 'UsingVideoPlayer',
      active
    });
  }

  public isFullScreen() {
    return isFullScreen();
  }

  protected _onFullScreen(fullScreenButton: HTMLElement, noEvent?: boolean) {
    const isFull = isFullScreen();
    this.wrapper.classList.toggle('ckin__fullscreen', isFull);
    if(!isFull) {
      fullScreenButton.replaceChildren(Icon('fullscreen'));
      fullScreenButton.setAttribute('title', 'Full Screen');
    } else {
      fullScreenButton.replaceChildren(Icon('smallscreen'));
      fullScreenButton.setAttribute('title', 'Exit Full Screen');
    }

    !noEvent && this.onFullScreen?.(isFull);
  }

  public dimBackground() {
    this.wrapper.classList.add('dim-background');
  }

  public setTimestamp(timestamp: number) {
    setCurrentTime(this.video, timestamp);
    this.togglePlay(true);
  }

  public cleanup() {
    super.cleanup();
    this.listenerSetter.removeAll();
    this.progress?.removeListeners();
    this.volumeSelector?.removeListeners();
    this.qualityLevelsButton?.dispose();
    this.playbackRateButton?.dispose();
    this.speedDragHandler?.dispose();
    this.preview?.dispose();
    this.onMenuToggle =
      this.onTimePreviewToggle =
      this.onPip =
      this.onVolumeChange =
      this.onFullScreen =
      this.onFullScreenToPip =
      this.shouldEnableSoundOnClick =
      undefined;

    this.progress?.cleanup();

    // * the picture-in-picture stand-in (made before the video loaded) goes with the player, with its canvas stream
    if(this.emptyPipVideo) {
      stopStreamTracks(this.emptyPipVideo.srcObject as MediaStream);
      clearMediaElementSource(this.emptyPipVideo);
      this.emptyPipVideo.remove();
      this.emptyPipVideo = undefined;
    }

    this.toggleActivity(false);
  }

  public unmount() {
    [this.mainToggle, this.gradient, this.controls].forEach((element) => {
      element.remove();
    });
  }

  public setupLiveMenu(buttons: ButtonMenuItemOptionsVerifiable[]) {
    this.liveMenuButton = ButtonMenuToggle({
      direction: 'top-left',
      buttons: buttons,
      buttonOptions: {
        noRipple: true
      }
    });
    this.wrapper.querySelector('.right-controls').prepend(this.liveMenuButton);
  }

  public updateLiveViewersCount(count: number) {
    this.wrapper.querySelector('.left-controls-watching').replaceChildren(i18n('Rtmp.Watching', [numberThousandSplitterForWatching(Math.max(1, count))]));
  }

  get inPip() {
    return this._inPip;
  }
}
