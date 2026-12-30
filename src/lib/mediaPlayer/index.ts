import appMediaPlaybackController from '@components/appMediaPlaybackController';
import animationIntersector from '@components/animationIntersector';
import {IS_APPLE_MOBILE, IS_CHROMEOS, IS_MOBILE} from '@environment/userAgent';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import cancelEvent from '@helpers/dom/cancelEvent';
import {bindActiveWindowListener, getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import ListenerSetter, {Listener} from '@helpers/listenerSetter';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import ControlsHover from '@helpers/dom/controlsHover';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import {addFullScreenListener, cancelFullScreen, exitNativeVideoFullscreen, getFullScreenElement, isFullScreen, requestFullScreen} from '@helpers/dom/fullScreen';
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
import {attachClickEvent, isTouchPress} from '@helpers/dom/clickEvent';
import playOrPlayMuted from '@helpers/dom/playOrPlayMuted';
import ButtonIcon from '@components/buttonIcon';
import Button from '@components/button';
import Icon from '@components/icon';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import {_i18n, i18n} from '@lib/langPack';
import {getIconButtonLabelKey} from '@helpers/dom/iconButtonLabel';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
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
import {createSubtitlesButton} from '@lib/mediaPlayer/subtitlesButton';
import type {SubtitleSource} from '@lib/mediaPlayer/subtitleAudio';

import {createQualityLevelsSwitchButton} from './qualityLevelsSwitchButton';
import {createPlaybackRateButton} from './playbackRateButton';
import {createSpeedDragHandler} from './speedDragHandler';
import {createPreview} from './preview';


export default class VideoPlayer extends ControlsHover {
  public video: HTMLVideoElement;
  protected wrapper: HTMLElement;
  protected progress: MediaProgressLine;
  protected skin: 'default';
  protected live?: boolean;

  protected listenerSetter: ListenerSetter;

  protected playbackRateButton: ReturnType<typeof createPlaybackRateButton>;
  private subtitlesButton: ReturnType<typeof createSubtitlesButton>;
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

  protected onMenuToggle?: (open: boolean) => void;
  protected onTimePreviewToggle?: (visible: boolean) => void;
  protected onPip?: (pip: boolean) => void;
  protected onPipClose?: () => void;
  protected onVolumeChange?: VolumeSelector['onVolumeChange'];
  protected onFullScreen?: (active: boolean) => void;

  protected canPause: boolean;
  protected canSeek: boolean;

  protected _inPip = false;

  protected _width?: number;
  protected _height?: number;

  protected emptyPipVideo?: HTMLVideoElement;
  protected debouncedPip: (pip: boolean) => void;
  protected debouncePipTime: number;
  public emptyPipVideoSource: CanvasImageSource;

  protected listenKeyboardEvents?: 'always' | 'fullscreen';
  private isCovered: () => boolean;
  private inline: boolean;
  private activity = false;
  protected useGlobalVolume?: VolumeSelector['useGlobalVolume'];
  public volumeSelector: VolumeSelector;
  protected isPlaying: boolean;
  protected shouldEnableSoundOnClick?: () => boolean;

  protected previewParams: Parameters<typeof createPreview>[0];
  protected previewVisible: Accessor<boolean>;
  protected previewSetVisible: Setter<boolean>;
  protected previewTime: Accessor<number>;
  protected previewSetTime: Setter<number>;

  constructor({
    video,
    subtitleSource,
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
    isCovered = () => overlayCounter.overlaysActive > 1,
    useGlobalVolume,
    onVolumeChange,
    onFullScreen,
    inline = false,
    shouldEnableSoundOnClick,
    storyboard
  }: {
    video: HTMLVideoElement,
    subtitleSource?: SubtitleSource,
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
    isCovered?: () => boolean,
    useGlobalVolume?: VolumeSelector['useGlobalVolume'],
    onVolumeChange?: VideoPlayer['onVolumeChange'],
    onFullScreen?: (active: boolean) => void,
    inline?: boolean,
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

    this.listenKeyboardEvents = listenKeyboardEvents;
    this.isCovered = isCovered;
    this.inline = inline;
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

    if(!inline) this.video.playbackRate = appMediaPlaybackController.playbackRate;

    this.listenerSetter = new ListenerSetter();

    this.setup({
      element: this.wrapper,
      listenerSetter: this.listenerSetter,
      canHideControls: () => {
        if(this.video.paused || this.volumeSelector?.mousedown || this.progress?.mousedown) return false;
        if(this.playbackRateButton?.controls.isMenuOpen()) return false;
        if(this.qualityLevelsButton?.controls.isMenuOpen()) return false;
        if(this.subtitlesButton?.element.classList.contains('menu-open')) return false;

        return true;
      },
      canShowControls: () => {
        if(this.speedDragHandler?.controls.isChangingSpeed()) return false;
        return true;
      },
      showOnLeaveToClassName: ['media-viewer-caption', 'media-viewer-topbar', 'media-viewer-album-thumbs'],
      ignoreClickClassName: 'ckin__controls'
    });

    if(!container) {
      video.parentNode?.insertBefore(this.wrapper, video);
      this.wrapper.appendChild(video);
    }

    this.skin = 'default';

    this.stylePlayer(duration, subtitleSource);

    if(this.skin === 'default' && !live) {
      const controls = this.controls = this.wrapper.querySelector('.default__controls.ckin__controls') as HTMLDivElement;
      this.gradient = this.controls.previousElementSibling as HTMLElement;
      if(inline && Modes.a11y) this.addEventListener('toggleControls', (show) => {
        controls.inert = !show;
      });

      if(this.previewParams) {
        this.preview = createPreview(this.previewParams);
      }

      const debouncedToggleControls = debounce((show: boolean) => {
        this.wrapper.classList.toggle('show-time', show);
      }, 200, false, true);

      this.listenerSetter.addCleanup(() => debouncedToggleControls.clearTimeout());
      this.addEventListener('toggleControls', debouncedToggleControls);

      this.progress = new MediaProgressLine({
        videoTimestamps,
        useTransform: inline,
        withTime: true,
        appendToTimeElement: this.preview?.element,
        onSeekStart: () => {
          this.wrapper.classList.add('is-seeking');
        },
        onSeekEnd: (wasPlaying) => {
          this.wrapper.classList.remove('is-seeking');
          if(!inline) return true;
          if(!wasPlaying || !video.autoplay) return false;
          // A focused scrubber may have stayed mounted while the video scrolled out of view.
          const item = animationIntersector.getAnimations(video)[0];
          if(!item) return true;
          animationIntersector.checkAnimation(item);
          return false;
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
      if(inline && !Modes.a11y) {
        controls.querySelectorAll<HTMLElement>('button, input').forEach((control) => control.tabIndex = -1);
      }
    }

    if(play) {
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

    const moveFocus = isPlaying && Modes.a11y && this.mainToggle?.matches(':focus-visible');
    this.wrapper.classList.toggle('is-playing', isPlaying);
    const icon: Icon = isPlaying ? 'pause_filled' : 'play_filled';
    const labelKey = getIconButtonLabelKey(icon);
    this.toggles.forEach((toggle) => {
      toggle.replaceChildren(Icon(icon));
      if(labelKey) _i18n(toggle, labelKey, undefined, 'aria-label');
    });
    if(moveFocus) this.toggles[0].focus({preventScroll: true});
  }

  private stylePlayer(initDuration: number | undefined, subtitleSource?: SubtitleSource) {
    const {wrapper, video, skin, listenerSetter, live, inline} = this;
    // A stream's duration is Infinity until its metadata arrives.
    const getDuration = () => getKnownDuration(video.duration, initDuration ?? 0);

    wrapper.classList.add(skin);
    if(live) wrapper.classList.add(`${skin}-live`);

    const html = this.buildControls();
    wrapper.insertAdjacentHTML('beforeend', html);
    const controlsEl = wrapper.querySelector<HTMLElement>(`.${skin}__controls`);
    if(controlsEl) keepLeftToRight(controlsEl);
    let timeDuration: HTMLElement | undefined;

    const onPlayCallbacks: (() => void)[] = [], onPauseCallbacks: (() => void)[] = [];
    if(skin === 'default') {
      if(this.canPause && !inline) {
        const mainToggle = this.mainToggle = Button(`${skin}__button--big toggle`, {noRipple: true, icon: 'play_filled'});
        attachClickEvent(mainToggle, (e) => {
          // A tap on Play is not a tap on the video that hides the controls.
          e.stopPropagation();
          this.togglePlay(true);
          if(IS_TOUCH_SUPPORTED) this.showControls();
        }, {listenerSetter, pressOnClick: true});
        wrapper.firstElementChild?.after(mainToggle);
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
        this.playbackRateButton = createPlaybackRateButton({skin, onMenuToggle: (open) => this.onMenuToggle?.(open), media: inline ? video : undefined});
      }
      if(!IS_MOBILE && wrapper.ownerDocument.pictureInPictureEnabled) {
        this.pipButton = ButtonIcon(`pip ${skin}__button pip`, {noRipple: true, ariaLabel: 'PictureInPicture'});
      }
      const fullScreenButton = ButtonIcon(` ${skin}__button`, {noRipple: true});

      rightControls.append(...[
        this.playbackRateButton?.element,
        !inline && this.createQualityLevelsButton(),
        this.pipButton,
        fullScreenButton
      ].filter((el): el is HTMLElement => !!el));

      const updateSubtitles = () => {
        if(!subtitleSource || live) return;
        if(inline && !this.isFullScreen()) {
          if(!this.subtitlesButton) return;
          const restoreFocus = Modes.a11y && wrapper.contains(wrapper.ownerDocument.activeElement);
          this.subtitlesButton.dispose();
          this.subtitlesButton = undefined;
          if(restoreFocus) refocusIfLost(fullScreenButton);
        } else if(!this.subtitlesButton) {
          this.subtitlesButton = createSubtitlesButton(video, wrapper, subtitleSource, getDuration, fullScreenButton, this.onMenuToggle);
          if(this.subtitlesButton) rightControls.prepend(this.subtitlesButton.element);
        }
      };
      updateSubtitles();

      const timeElapsed = wrapper.querySelector('.ckin__time-elapsed');
      timeDuration = wrapper.querySelector('.ckin__time-duration') as HTMLElement;

      const volumeSelector = this.volumeSelector = new VolumeSelector({
        listenerSetter,
        vertical: false,
        keepLTR: !inline,
        media: video,
        useGlobalVolume: this.useGlobalVolume,
        onVolumeChange: this.onVolumeChange
      });

      volumeSelector.btn.classList.remove('btn-icon');
      if(timeElapsed) {
        timeElapsed.parentElement?.before(volumeSelector.btn);
      } else {
        leftControls.lastElementChild?.before(volumeSelector.btn);
      }

      this.toggles.forEach((button) => {
        attachClickEvent(button, () => {
          this.togglePlay();
        }, {listenerSetter: this.listenerSetter});
      });

      if(this.pipButton) {
        attachClickEvent(this.pipButton, this.requestPictureInPicture, {listenerSetter: this.listenerSetter});

        if(!inline) {
          this.debouncePipTime = 20;
          const debouncedPip = debounce(this._onPip, this.debouncePipTime, false, true);
          this.debouncedPip = debouncedPip;
          listenerSetter.addCleanup(() => debouncedPip.clearTimeout());
          this.addPipListeners(video);
        }
      }

      if(!IS_TOUCH_SUPPORTED && this.canPause) {
        attachClickEvent(video, (e) => {
          if(inline) {
            if(!this.isFullScreen()) return;
            cancelEvent(e);
          }
          if(this.checkInteraction() || video.dataset.wasChangingSpeed) {
            return;
          }

          this.togglePlay();
        }, {listenerSetter: this.listenerSetter});
      }

      if(this.listenKeyboardEvents) {
        listenerSetter.addCleanup(bindActiveWindowListener((win) => win.document, 'keydown', (e) => {
          if(
            this.isCovered() ||
            // Cancelling Space on a focused button eats its click. Links open with Enter and leave Space to the player.
            (Modes.a11y && (e.defaultPrevented || contextMenuController.isOpened() || (
              e.code === 'Space' &&
              (e.target as HTMLElement).closest?.('button, select, textarea, input:not([type="range"])')
            ))) ||
            getAppWindow().document.pictureInPictureElement === video ||
            (this.listenKeyboardEvents === 'fullscreen' && !this.isFullScreen()) ||
            (inline && (e.target as HTMLElement).matches?.('input[type="range"]') && e.key.startsWith('Arrow'))
          ) {
            return;
          }

          const {key, code} = e;
          // With Ctrl, Cmd or Alt these keys belong to the browser or the system, and Option types a character.
          const isAlone = !e.ctrlKey && !e.metaKey && !e.altKey;

          let good = true;
          if(code === 'KeyC' && isAlone && !e.shiftKey && this.subtitlesButton) {
            if(e.repeat || e.isComposing || e.defaultPrevented || contextMenuController.isOpened() ||
              isTargetAnInput(e.target as HTMLElement) || (e.target as HTMLElement).tagName === 'SELECT') return;
            good = this.subtitlesButton.toggle();
          } else if(code === 'KeyF' && isAlone) {
            this.toggleFullScreen();
          } else if(code === 'KeyM' && isAlone) {
            volumeSelector.onMuteClick();
          } else if(code === 'Space' && this.canPause) {
            this.togglePlay();
          } else if(e.altKey && !IS_CHROMEOS && (code === 'Equal' || code === 'Minus') && this.canSeek) { // ChromeOS minimizes and maximizes windows with these
            const add = code === 'Equal' ? 1 : -1;
            this.playbackRateButton.controls.changeRateByAmount(add);
          } else if(isAlone && !e.shiftKey && this.canSeek && (key === 'ArrowLeft' || key === 'ArrowRight') && wrapper.classList.contains('ckin__fullscreen')) {
            if(key === 'ArrowLeft') appMediaPlaybackController.seekBackward({action: 'seekbackward', seekOffset: 5}, video);
            else appMediaPlaybackController.seekForward({action: 'seekforward', seekOffset: 5}, video);
          } else {
            good = false;
          }

          if(good) {
            cancelEvent(e);
            return false;
          }
        }));
      }

      if(this.canPause && !inline) {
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
        if(!isTouchPress() && (!inline || this.isFullScreen())) {
          this.toggleFullScreen();
        }
      });

      attachClickEvent(fullScreenButton, () => {
        this.toggleFullScreen();
      }, {listenerSetter: this.listenerSetter});

      const onFullScreenChange = () => {
        if(inline) updateSubtitles();
        this._onFullScreen(fullScreenButton);
      };
      if(inline && IS_APPLE_MOBILE) {
        listenerSetter.add(video)('webkitbeginfullscreen', onFullScreenChange);
        listenerSetter.add(video)('webkitendfullscreen', () => {
          // Safari's native controls bypass togglePlay.
          video.autoplay = !video.paused;
          onFullScreenChange();
        });
      } else {
        addFullScreenListener(wrapper, onFullScreenChange, listenerSetter);
      }
      this._onFullScreen(fullScreenButton, true);

      if(timeElapsed) {
        const updateElapsed = () => timeElapsed.textContent = toHHMMSS(video.currentTime | 0);
        updateElapsed();
        listenerSetter.add(video)('timeupdate', () => {
          if(!video.paused && !this.isPlaying) {
            console.warn('video: fixing missing play event');
            simulateEvent(video, 'play');
          }

          updateElapsed();
        });
      }

      const onPlay = () => {
        wrapper.classList.add('played');

        if((!IS_TOUCH_SUPPORTED || inline) && !live) {
          onPlayCallbacks.push(() => {
            this.hideControls(true);
          });
        }

        indexOfAndSplice(onPlayCallbacks, onPlay);
      };

      if(inline) onPlay();
      else onPlayCallbacks.push(onPlay);
      onPauseCallbacks.push(() => {
        this.showControls(false);
      });

      if(!inline && !live) listenerSetter.add(appMediaPlaybackController)('playbackParams', () => {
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
      const durationEl = timeDuration;
      if(getDuration()) {
        durationEl.textContent = toHHMMSS(Math.round(getDuration()));
      } else {
        onMediaLoad(video).then(() => {
          const duration = getDuration();
          if(duration) durationEl.textContent = toHHMMSS(Math.round(duration));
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
    const target = e.target;
    if(!target) return;
    const onPause = () => {
      clearTimeout(timeout);
      this.onPipClose?.();
    };
    const listener = this.listenerSetter.add(target)('pause', onPause, {once: true}) as any as Listener;
    const timeout = setTimeout(() => {
      this.listenerSetter.remove(listener);
    }, this.debouncePipTime);
  };

  protected onEnterPictureInPicture = (e: Event) => {
    this.debouncedPip(true);
    const target = e.target;
    if(target) {
      this.listenerSetter.add(target)('leavepictureinpicture', this.onEnterPictureInPictureLeave, {once: true});
    }
  };

  protected onLeavePictureInPicture = () => {
    this.debouncedPip(false);
  };

  protected addPipListeners(video: HTMLVideoElement) {
    this.listenerSetter.add(video)('enterpictureinpicture', this.onEnterPictureInPicture);
    this.listenerSetter.add(video)('leavepictureinpicture', this.onLeavePictureInPicture);
  }

  public requestPictureInPicture = async() => {
    if(this.inline || this.video.duration) {
      this.video.requestPictureInPicture();
      this.checkInteraction();
      return;
    }

    let emptyPipVideo = this.emptyPipVideo;
    if(!emptyPipVideo) {
      const {width, height} = this;
      emptyPipVideo = this.emptyPipVideo = document.createElement('video');
      emptyPipVideo.autoplay = true;
      emptyPipVideo.muted = true;
      emptyPipVideo.playsInline = true;
      emptyPipVideo.style.position = 'absolute';
      emptyPipVideo.style.visibility = 'hidden';
      getOverlayRoot().prepend(emptyPipVideo);
      emptyPipVideo.srcObject = createCanvasStream({width, height, image: this.emptyPipVideoSource});
      this.addPipListeners(emptyPipVideo);
    }

    const loaded = await onMediaLoad(emptyPipVideo).then(() => true, () => false);
    if(!loaded || this.emptyPipVideo !== emptyPipVideo) return;
    emptyPipVideo.requestPictureInPicture();

    onMediaLoad(this.video).then(() => {
      if(getAppWindow().document.pictureInPictureElement === this.emptyPipVideo) {
        getAppWindow().document.exitPictureInPicture();
        this.video.requestPictureInPicture();
      }
    });
  };

  public togglePlay(isPaused = this.video.paused) {
    // The animation intersector resumes autoplay on a scroll or a return to the tab.
    if(this.inline) this.video.autoplay = isPaused;
    appMediaPlaybackController.toggle(isPaused, this.video);
  }

  private buildControls() {
    const skin = this.skin;

    if(skin === 'default') {
      // the no-break space: with no room for both, the slash goes to the next line with the duration (_ckin.scss)
      const time = this.live ?
        '<span class="left-controls-watching" dir="auto"></span>' :
        '<time class="ckin__time-elapsed">0:00</time> <span>/&nbsp;</span><time class="ckin__time-duration">0:00</time>';

      return `
      <div class="${skin}__gradient-bottom ckin__controls"></div>
      <div class="${skin}__controls ckin__controls">
        <div class="bottom-controls night">
          <div class="left-controls">
            <div class="ckin__time">${time}</div>
          </div>
          <div class="right-controls"></div>
        </div>
      </div>`;
    }

    return '';
  }

  public cancelFullScreen() {
    if(this.isFullScreen()) {
      this.toggleFullScreen();
    }
  }

  protected toggleFullScreen() {
    const player = this.wrapper;

    if(IS_APPLE_MOBILE) {
      if(!exitNativeVideoFullscreen(this.video)) (this.video as any).webkitEnterFullscreen();
      return;
    }

    if(!isFullScreen()) {
      // Fullscreen can't be entered from a Document PiP window: the API is disabled there by spec and Chrome won't carry the click's user activation over to the tab. Rather than fail silently, tell the user to return to the tab first
      if(isClientPipOpen()) {
        toastNew({langPackKey: 'ClientPip.FullscreenHint'});
        return;
      }

      requestFullScreen(player);
      this.checkInteraction();
    } else {
      cancelFullScreen();
    }
  }

  private toggleActivity(active: boolean) {
    if(this.inline && !this.isFullScreen()) active = false;
    if(active === this.activity) return;
    this.activity = active;
    apiManagerProxy.invokeVoid('toggleUninteruptableActivity', {
      activity: this.inline ? 'InlineVideoFullscreen' : 'UsingVideoPlayer',
      active
    });
  }

  public isFullScreen() {
    if(this.inline && IS_APPLE_MOBILE) return !!(this.video as any).webkitDisplayingFullscreen;
    return getFullScreenElement() === this.wrapper;
  }

  protected _onFullScreen(fullScreenButton: HTMLElement, noEvent?: boolean) {
    const isFull = this.isFullScreen();
    if(this.inline && !noEvent) this.toggleActivity(this.isPlaying);
    this.wrapper.classList.toggle('ckin__fullscreen', isFull);
    const icon: Icon = isFull ? 'smallscreen' : 'fullscreen';
    fullScreenButton.replaceChildren(Icon(icon));
    const titleKey = getIconButtonLabelKey(icon);
    if(titleKey) _i18n(fullScreenButton, titleKey, undefined, 'title');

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
    if(this.inline && this.playbackRateButton?.controls.isMenuOpen()) contextMenuController.close();
    super.cleanup();
    this.listenerSetter.removeAll();
    this.volumeSelector?.removeListeners();
    this.qualityLevelsButton?.dispose();
    this.subtitlesButton?.dispose();
    this.playbackRateButton?.dispose();
    this.speedDragHandler?.dispose();
    this.preview?.dispose();
    this.onMenuToggle =
      this.onTimePreviewToggle =
      this.onPip =
      this.onVolumeChange =
      this.onFullScreen =
      this.shouldEnableSoundOnClick =
      undefined;

    this.progress?.cleanup();

    if(this.emptyPipVideo) {
      stopStreamTracks(this.emptyPipVideo.srcObject as MediaStream);
      clearMediaElementSource(this.emptyPipVideo);
      this.emptyPipVideo.remove();
      this.emptyPipVideo = undefined;
    }

    this.toggleActivity(false);
  }

  public unmount() {
    this.mainToggle?.remove();
    this.gradient.remove();
    this.controls.remove();
    this.wrapper.classList.remove('ckin__player', this.skin, 'show-controls', 'is-playing', 'played', 'show-time', 'is-seeking', 'ckin__fullscreen');
    this.video.classList.remove('ckin__video');
  }

  public setupLiveMenu(buttons: ButtonMenuItemOptionsVerifiable[]) {
    this.liveMenuButton = ButtonMenuToggle({
      direction: 'top-left',
      buttons: buttons,
      buttonOptions: {
        noRipple: true
      }
    });
    this.wrapper.querySelector('.right-controls')?.prepend(this.liveMenuButton);
  }

  public updateLiveViewersCount(count: number) {
    this.wrapper.querySelector('.left-controls-watching')?.replaceChildren(i18n('Rtmp.Watching', [numberThousandSplitterForWatching(Math.max(1, count))]));
  }

  get inPip() {
    return this._inPip;
  }
}
