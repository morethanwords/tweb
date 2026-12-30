import safePlay from '@helpers/dom/safePlay';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import {getOverlayRoot} from '@helpers/appWindow';
import deepEqual from '@helpers/object/deepEqual';
import tsNow from '@helpers/tsNow';

const ASSETS_PATH = 'assets/audio/';

type PlayOptions<AssetMap extends Record<string, string>> = {
  name: keyof AssetMap,
  /** a file of its own to play in the asset's place (a notification's ringtone) */
  src?: string,
  loop?: boolean,
  volume?: number
};

export default class AudioAssetPlayer<AssetMap extends Record<string, string>> {
  private static container: HTMLElement;
  private audio: HTMLAudioElement;
  private tempId: number;
  private assetName: keyof AssetMap | undefined;
  private lastOptions: PlayOptions<AssetMap>;
  private nextAt: number;

  constructor(private assets: AssetMap) {
    this.tempId = 0;

    if(!AudioAssetPlayer.container) {
      AudioAssetPlayer.container = document.createElement('div');
      AudioAssetPlayer.container.id = 'audio-asset-player';
      getOverlayRoot().append(AudioAssetPlayer.container);
    }
  }

  /** @param onFail the browser refused to play, the file is no sound, or another one was asked for meanwhile */
  public play(options: PlayOptions<AssetMap>, onFail?: () => void) {
    ++this.tempId;
    this.assetName = options.name;
    this.lastOptions = options;

    try {
      const audio = this.load(options.name, options.src);
      audio.autoplay = true;
      audio.loop = options.loop ?? false;
      audio.volume = options.volume ?? 1;
      audio.setAttribute('name', options.name as string);
      AudioAssetPlayer.container.append(audio);
      safePlay(audio, onFail);
    } catch(e) {
      console.error('playSound', options.name, e);
    }
  }

  /**
   * Chromium puts off loading media in a hidden tab that has played nothing yet until the tab is shown: a sound meant
   * for a hidden tab is loaded while the tab can still be seen.
   */
  public load(name: keyof AssetMap, src = ASSETS_PATH + this.assets[name]) {
    const audio = this.createAudio();
    if(audio.getAttribute('src') === src && !audio.error) {
      audio.currentTime = 0;
    } else {
      audio.src = src;
    }

    return audio;
  }

  /**
   * For a sound loaded beforehand, right after it was played: when the browser refuses it (nobody has touched the page
   * yet) or puts it off until the tab is shown, it is dropped rather than heard late.
   * @returns whether it was dropped
   */
  public dropUnheard() {
    const {audio} = this;
    // * a refused play() leaves the element paused at once, in Chromium, Firefox and WebKit alike
    if(!audio.paused && !(document.hidden && audio.readyState === HTMLMediaElement.HAVE_NOTHING)) {
      return false;
    }

    audio.pause();
    return true;
  }

  /** @returns whether it was played, not throttled */
  public playWithThrottle(options: PlayOptions<AssetMap>, throttle: number) {
    const now = tsNow();
    if(this.nextAt && now < this.nextAt && deepEqual(this.lastOptions, options)) {
      return false;
    }

    this.nextAt = now + throttle;
    this.play(options);
    return true;
  }

  public playIfDifferent(options: PlayOptions<AssetMap>) {
    if(this.assetName !== options.name) {
      this.play(options);
    }
  }

  public createAudio() {
    let {audio} = this;
    if(audio) {
      return audio;
    }

    audio = this.audio = new Audio();
    safePlay(audio);
    return audio;
  }

  public stop() {
    // Forget the asset too, otherwise `playIfDifferent` stays deaf to the same
    // sound after a stop — a call that reconnects twice would play the reconnect
    // tone only the first time.
    this.assetName = undefined;

    if(!this.audio) {
      return;
    }

    this.audio.pause();
  }

  /** Stops and lets go of the file, which a revoked object URL alone does not */
  public unload() {
    this.stop();
    if(this.audio) clearMediaElementSource(this.audio);
  }

  public cancelDelayedPlay() {
    ++this.tempId;
  }

  public playWithTimeout(options: PlayOptions<AssetMap>, timeout: number) {
    const tempId = ++this.tempId;
    setTimeout(() => {
      if(this.tempId !== tempId) {
        return;
      }

      this.play(options);
    }, timeout);
  }
}
