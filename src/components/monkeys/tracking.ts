import InputField from '@components/inputField';
import lottieLoader from '@lib/lottie/lottieLoader';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import CodeInputFieldCompat from '@components/codeInputField';
import {fastRaf} from '@helpers/schedulers';
import withTimeout from '@helpers/schedulers/withTimeout';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import noop from '@helpers/noop';

const IDLE_ASSET = 'TwoFactorSetupMonkeyIdle';
const TRACKING_ASSET = 'TwoFactorSetupMonkeyTracking';

const PRELOAD_WAIT_MS = 1000;

let loaded: Promise<void>;

/** Loads what the monkey is drawn from (its two animations and the lottie engine) so the card opens with it drawn; started on the card before it. Resolves once loaded or after PRELOAD_WAIT_MS, never rejects; a failed load is retried by the next call */
export function preloadTrackingMonkey() {
  loaded ??= forgetFailedRequest(Promise.all([
    lottieLoader.loadLottieEngine(),
    lottieLoader.loadAnimationFromURLManually(IDLE_ASSET),
    lottieLoader.loadAnimationFromURLManually(TRACKING_ASSET)
  ]).then(noop), () => loaded, () => loaded = undefined);

  return withTimeout(loaded, PRELOAD_WAIT_MS).catch(noop);
}

export default class TrackingMonkey {
  public container: HTMLElement;

  protected max = 45;
  protected needFrame = 0;

  protected animation: LottiePlayer;
  protected idleAnimation: LottiePlayer;

  protected loadPromise: Promise<any>;

  constructor(protected inputField: InputField | CodeInputFieldCompat, protected size: number) {
    this.container = document.createElement('div');
    this.container.classList.add('media-sticker-wrapper');

    const input = inputField.input;

    input.addEventListener('blur', () => {
      this.playAnimation(0);
    });

    const isCodeInputField = inputField instanceof CodeInputFieldCompat;

    if(isCodeInputField) {
      input.addEventListener('focus', () => {
        this.playAnimation(1);
      });

      input.addEventListener('input', (e) => {
        fastRaf(() => {
          const frac = (1 + inputField.value.length) / inputField.options.length;
          this.playAnimation(frac * this.max);
        })
      });
    } else {
      input.addEventListener('input', (e) => {
        this.playAnimation(inputField.value.length);
      });
    }
  }

  // 1st symbol = frame 15
  // end symbol = frame 165
  public playAnimation(length: number) {
    if(!this.animation) return;

    length = Math.min(length, 30);
    let frame: number;
    if(length) {
      frame = Math.round(Math.min(this.max, length) * (165 / this.max) + 11.33);

      if(this.idleAnimation) {
        this.idleAnimation.stop(true);
        this.idleAnimation.canvas[0].style.display = 'none';
      }

      this.animation.canvas[0].style.display = '';
    } else {
      frame = 0;
    }

    const direction = this.needFrame > frame ? -1 : 1;

    this.animation.setDirection(direction);
    if(this.needFrame !== 0 && frame === 0) {
      this.animation.setSpeed(7);
    }
    this.needFrame = frame;

    this.animation.play();
  }

  public load() {
    if(this.loadPromise) return this.loadPromise;
    return this.loadPromise = Promise.all([
      lottieLoader.loadAnimationAsAsset({
        container: this.container,
        loop: true,
        autoplay: true,
        width: this.size,
        height: this.size
      }, IDLE_ASSET).then((animation) => {
        this.idleAnimation = animation;

        // ! animationIntersector will stop animation instantly
        if(!this.inputField.value.length) {
          animation.play();
        }

        return lottieLoader.waitForFirstFrame(animation);
      }),

      lottieLoader.loadAnimationAsAsset({
        container: this.container,
        loop: false,
        autoplay: false,
        width: this.size,
        height: this.size
      }, TRACKING_ASSET).then((_animation) => {
        this.animation = _animation;

        if(!this.inputField.value.length) {
          this.animation.canvas[0].style.display = 'none';
        }

        this.animation.addEventListener('enterFrame', (currentFrame) => {
          if((this.animation.direction === 1 && currentFrame >= this.needFrame) ||
            (this.animation.direction === -1 && currentFrame <= this.needFrame)) {
            this.animation.setSpeed(1);
            this.animation.pause();
          }

          if(currentFrame === 0 && this.needFrame === 0) {
            if(this.idleAnimation) {
              this.idleAnimation.canvas[0].style.display = '';
              this.idleAnimation.play();
              this.animation.canvas[0].style.display = 'none';
            }
          }
        });

        return lottieLoader.waitForFirstFrame(_animation);
      })
    ]);
  }

  public remove() {
    if(this.animation) this.animation.remove();
    if(this.idleAnimation) this.idleAnimation.remove();
  }
}
