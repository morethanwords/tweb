import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import ListenerSetter from '@helpers/listenerSetter';
import safeAssign from '@helpers/object/safeAssign';
import {_tgico} from '@helpers/tgico';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import Button, {replaceButtonIcon} from '@components/button';
import Modes from '@config/modes';
import {getMuteButtonLabelKey} from '@helpers/dom/iconButtonLabel';
import I18n from '@lib/langPack';
import RangeSelector from '@components/rangeSelector';

const className = 'player-volume';

export default class VolumeSelector extends RangeSelector {
  private static ICONS: Icon[] = ['volume_off_filled', 'volume_mute_filled', 'volume_down_filled', 'volume_up_filled'];
  public btn: HTMLElement;
  protected icon: HTMLSpanElement;
  protected listenerSetter: ListenerSetter;
  protected vertical: boolean;
  protected media: HTMLMediaElement;
  protected useGlobalVolume: 'auto';
  private muteButton: HTMLElement;
  private muteButtonLabel: I18n.IntlElement | undefined;
  protected onVolumeChange: ((type: 'global' | 'click') => void) | undefined;
  protected ignoreGlobalEvents: boolean;

  constructor(options: {
    listenerSetter: ListenerSetter,
    useGlobalVolume?: VolumeSelector['useGlobalVolume'],
    vertical?: boolean,
    media?: HTMLMediaElement,
    maxVolume?: number,
    onVolumeChange?: VolumeSelector['onVolumeChange'],
    keepLTR?: boolean
  }) {
    super({
      ariaLabel: 'AccDescr.Volume',
      step: 0.01,
      min: 0,
      max: options.maxVolume ?? 1,
      vertical: options.vertical,
      keepLTR: options.keepLTR
    }, 1);

    safeAssign(this, options);

    this.setListeners();
    this.setHandlers({
      onScrub: (_value) => {
        const value = Math.max(Math.min(_value, this.max), 0);

        if(this.useGlobalVolume) {
          this.modifyGlobal(() => {
            appMediaPlaybackController.muted = false;
            this.writeGlobalVolume(value);
          });
        }

        this.setVolume({volume: value, muted: false, eventType: 'click'});
      },
      onMouseUp: () => {
        if(this.useGlobalVolume && this.value) appMediaPlaybackController.rememberedVolume = this.value;
      }
    });

    const btn = this.btn = document.createElement('div');
    btn.classList.add('btn-icon', className);
    if(this.media && !this.useGlobalVolume) {
      this.muteButton = Button('player-volume__toggle', {asDiv: !Modes.a11y, noRipple: true});
      this.muteButtonLabel = new I18n.IntlElement({element: this.muteButton, property: 'aria-label'});
      btn.append(this.muteButton);
    }

    attachClickEvent(this.muteButton || btn, (e) => {
      if(!this.muteButton && !findUpClassName(e.target, className + '__icon') && e.target !== this.btn) {
        return;
      }

      this.onMuteClick(e);
    }, {listenerSetter: this.listenerSetter});

    if(this.useGlobalVolume) {
      this.listenerSetter.add(appMediaPlaybackController)('playbackParams', (params) => {
        if(this.ignoreGlobalEvents) {
          return;
        }

        this.setVolume({volume: this.readGlobalVolume(), muted: params.muted, eventType: 'global'});
      });

      this.setGlobalVolume();
    } else if(this.media) {
      this.setVolume({volume: this.media.volume, muted: this.media.muted});
    }

    btn.append(this.container);
  }

  public removeListeners() {
    super.removeListeners();
    this.onVolumeChange = undefined;
  }

  private modifyGlobal(callback: () => void) {
    this.ignoreGlobalEvents = true;
    callback();
    this.ignoreGlobalEvents = false;
  }

  public onMuteClick(e?: Event) {
    e && cancelEvent(e);

    const globalMuted = appMediaPlaybackController.muted;
    const {volume, muted} = this.media ?? {};

    if(this.useGlobalVolume) {
      if(!this.readGlobalVolume()) {
        this.writeGlobalVolume(Math.min(appMediaPlaybackController.rememberedVolume, this.max));
        appMediaPlaybackController.muted = false;
        return;
      }

      this.modifyGlobal(() => {
        appMediaPlaybackController.muted = !globalMuted;
      });
    }

    if(this.muteButton && !volume) {
      this.setVolume({volume: this.readGlobalVolume() || 1, muted: false, eventType: 'click'});
      return;
    }

    this.setVolume({
      volume: volume ?? this.readGlobalVolume(),
      muted: !(muted ?? globalMuted),
      eventType: 'click'
    });
  }

  // Media-bound sliders use the shared master. The pinned audio slider also reflects the voice-only boost.
  protected readGlobalVolume() {
    return this.media ? appMediaPlaybackController.volume : appMediaPlaybackController.getGlobalSliderVolume();
  }

  protected writeGlobalVolume(value: number) {
    if(this.media) {
      appMediaPlaybackController.volume = value;
    } else {
      appMediaPlaybackController.setGlobalSliderVolume(value);
    }
  }

  public setVolume = ({volume, muted, eventType}: {volume: number, muted: boolean, eventType?: 'global' | 'click'}) => {
    let iconIndex: number;
    if(!volume || muted) {
      iconIndex = 0;
    } else if(volume > .5) {
      iconIndex = 3;
    } else if(volume > 0 && volume < .25) {
      iconIndex = 1;
    } else {
      iconIndex = 2;
    }

    this.muteButtonLabel?.compareAndUpdate({key: getMuteButtonLabelKey(!iconIndex)});
    const newIcon = replaceButtonIcon(this.muteButton || this.btn, VolumeSelector.ICONS[iconIndex]);
    newIcon.classList.add(className + '__icon');

    if(this.media) {
      // HTMLMediaElement only accepts [0, 1]; a boosted voice value (or a stale persisted >1) must never reach it.
      this.media.volume = Math.min(volume, 1);
      this.media.muted = muted;
    }

    if(!this.mousedown) {
      // Another slider observes every intermediate step of a drag to zero.
      if(volume && this.useGlobalVolume && eventType === 'click') appMediaPlaybackController.rememberedVolume = volume;
      this.setProgress(muted ? 0 : volume);
    }

    eventType && this.onVolumeChange?.(eventType);
  };

  public setGlobalVolume = (eventType?: Parameters<VolumeSelector['setVolume']>[0]['eventType']) => {
    const volume = this.readGlobalVolume();
    const muted = appMediaPlaybackController.muted;
    return this.setVolume({volume, muted, eventType});
  };

  public setMaxVolume = (max: number) => {
    if(this.max === max) return;
    this.max = max;
    this.seek.max = '' + max;
    this.setFilled(+this.seek.value);
  };
}
