import safePlay from '@helpers/dom/safePlay';
import {getOverlayRoot} from '@helpers/appWindow';
import deepEqual from '@helpers/object/deepEqual';
import tsNow from '@helpers/tsNow';

const ASSETS_PATH = 'assets/audio/';

type PlayOptions<AssetMap extends Record<string, string>> = {
  name: keyof AssetMap,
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

  public play(options: PlayOptions<AssetMap>) {
    ++this.tempId;
    this.assetName = options.name;
    this.lastOptions = options;

    try {
      const audio = this.load(options.name);
      audio.autoplay = true;
      audio.loop = options.loop ?? false;
      audio.volume = options.volume ?? 1;
      audio.setAttribute('name', options.name as string);
      AudioAssetPlayer.container.append(audio);
      safePlay(audio);
    } catch(e) {
      console.error('playSound', name, e);
    }
  }

  /**
   * Chromium puts off loading media in a hidden tab that has played nothing yet until the tab is shown: a sound meant
   * for a hidden tab is loaded while the tab can still be seen.
   */
  public load(name: keyof AssetMap) {
    const audio = this.createAudio();
    const src = ASSETS_PATH + this.assets[name];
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
