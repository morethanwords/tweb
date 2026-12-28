import attachGrabListeners, {GrabEvent} from '@helpers/dom/attachGrabListeners';
import keepLeftToRight from '@helpers/dom/keepLeftToRight';
import {isElementRTL} from '@helpers/dom/isDocumentRTL';
import onRangeInlineArrowKey from '@helpers/dom/onRangeInlineArrowKey';
import clamp from '@helpers/number/clamp';
import safeAssign from '@helpers/object/safeAssign';
import {_i18n, LangPackKey} from '@lib/langPack';

export default class RangeSelector {
  public container: HTMLDivElement;
  protected filled: HTMLDivElement;
  protected seek: HTMLInputElement;

  public mousedown = false;
  private grabbed = false;
  private scrubbed = 0;
  protected rect: DOMRect;
  protected rtl = false;
  protected _removeListeners?: (() => void) | null;

  private events: Partial<{
    onMouseDown: RangeSelector['onMouseDown'],
    onMouseUp: RangeSelector['onMouseUp'],
    onScrub: (value: number) => void
  }> = {};

  protected decimals: number;

  protected step: number;
  protected min: number;
  protected max: number;
  protected withTransition = false;
  protected useTransform = false;
  protected useProperty = false;
  protected vertical = false;
  protected offsetAxisValue = 0;
  protected keepLTR = false;

  constructor(
    options: {
      step: RangeSelector['step'],
      ariaLabel?: LangPackKey,
      min?: RangeSelector['min'],
      max?: RangeSelector['max'],
      withTransition?: RangeSelector['withTransition'],
      useTransform?: RangeSelector['useTransform'],
      vertical?: RangeSelector['vertical'],
      useProperty?: RangeSelector['useProperty'],
      offsetAxisValue?: RangeSelector['offsetAxisValue'],
      keepLTR?: RangeSelector['keepLTR']
    },
    value = 0
  ) {
    safeAssign(this, options);

    this.container = document.createElement('div');
    this.container.classList.add('progress-line');
    if(this.keepLTR) {
      keepLeftToRight(this.container);
    }

    if(this.useTransform) {
      this.container.classList.add('use-transform');
    } else if(this.withTransition) {
      this.container.classList.add('with-transition');
    }

    this.filled = document.createElement('div');
    this.filled.classList.add('progress-line__filled');

    const seek = this.seek = document.createElement('input');
    seek.classList.add('progress-line__seek');
    seek.type = 'range';
    if(options.ariaLabel) _i18n(seek, options.ariaLabel, undefined, 'aria-label');
    seek.step = '' + this.step;
    this.setMinMax(this.min, this.max);
    seek.value = '' + value;

    if(value) {
      this.setProgress(value);
    }

    const stepStr = '' + this.step;
    const index = stepStr.indexOf('.');
    this.decimals = index === -1 ? 0 : stepStr.length - index - 1;

    this.container.append(this.filled, seek);
  }

  public setMinMax(min?: number, max?: number) {
    this.min = min ?? (this.min ??= 0);
    this.max = max ?? (this.max ??= 0);
    this.seek.min = '' + min;
    this.seek.max = '' + max;
  }

  get value() {
    return +this.seek.value;
  }

  public setHandlers(events: RangeSelector['events']) {
    this.events = events;
  }

  public setValueText(value?: string) {
    if(value === undefined) this.seek.removeAttribute('aria-valuetext');
    else this.seek.setAttribute('aria-valuetext', value);
  }

  protected onMouseMove = (event: GrabEvent) => {
    this.scrub(event);
  };

  protected onMouseDown = (event: GrabEvent) => {
    this.rect = this.container.getBoundingClientRect();
    this.rtl = !this.vertical && isElementRTL(this.container);
    this.mousedown = this.grabbed = true;
    this.scrub(event);
    this.container.classList.add('is-focused');
    this.events?.onMouseDown && this.events.onMouseDown(event);
  };

  protected onMouseUp = (event: GrabEvent) => {
    this.mousedown = false;
    // the native slider ends its own drag, with the last `input`, only after this event's listeners
    setTimeout(() => this.grabbed = this.mousedown, 0);
    this.container.classList.remove('is-focused');
    this.events?.onMouseUp && this.events.onMouseUp(event);
  };

  public setListeners() {
    this.seek.addEventListener('input', this.onInput);
    if(!this.vertical) this.seek.addEventListener('keydown', onRangeInlineArrowKey);
    this._removeListeners = attachGrabListeners(this.container, this.onMouseDown, this.onMouseMove, this.onMouseUp);
  }

  public onInput = () => {
    // the native slider is dragged along and sets its own value over the scrubbed (and snapped) one
    if(this.grabbed) {
      this.seek.value = '' + this.scrubbed;
      this.setFilled(this.scrubbed);
      return;
    }

    const value = +this.seek.value;
    this.setFilled(value);
    this.events?.onScrub && this.events.onScrub(value);
  };

  public setProgress(value: number) {
    this.seek.value = '' + value;
    return this.setFilled(+this.seek.value);
  }

  public addProgress(value: number) {
    this.seek.value = '' + (+this.seek.value + value);
    this.setFilled(+this.seek.value);
  }

  public setFilled(value: number) {
    let percents = (value - this.min) / (this.max - this.min);
    percents = clamp(percents, 0, 1);

    // using scaleX and width even with vertical because it will be rotated
    if(this.useTransform) {
      this.filled.style.transform = `scaleX(${percents})`;
    } else if(this.useProperty) {
      this.container.style.setProperty('--progress', '' + percents);
    } else {
      this.filled.style.width = (percents * 100) + '%';
    }

    return percents;
  }

  /**
   * Make sure rect is set
   * @returns value [0..1]
   */
  protected getValueByEvent(event: GrabEvent) {
    let rectMax = this.vertical ? this.rect.height : this.rect.width;

    if(this.offsetAxisValue) {
      rectMax -= this.offsetAxisValue;
    }

    let offsetAxisValue = clamp(
      this.vertical ?
        -(event.y - this.rect.bottom) :
        event.x - this.rect.left - this.offsetAxisValue / 2,
      0,
      rectMax
    );

    if(this.rtl) {
      offsetAxisValue = rectMax - offsetAxisValue;
    }

    return offsetAxisValue / rectMax;
  }

  protected scrub(event: GrabEvent, snapValue?: (value: number) => number) {
    let value = this.min + (this.getValueByEvent(event) * (this.max - this.min));

    if((value - this.min) < ((this.max - this.min) / 2)) {
      value -= this.step / 10;
    }

    value = +value.toFixed(this.decimals);
    value = clamp(value, this.min, this.max);
    if(snapValue) value = snapValue(value);

    this.scrubbed = value;
    this.setProgress(value);
    this.events?.onScrub && this.events.onScrub(value);

    return value;
  }

  public removeListeners() {
    this.grabbed = false;
    if(this._removeListeners) {
      this._removeListeners();
      this._removeListeners = null;
    }

    this.seek.removeEventListener('input', this.onInput);
    this.seek.removeEventListener('keydown', onRangeInlineArrowKey);

    this.events = {};
  }
}
