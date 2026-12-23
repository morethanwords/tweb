import {fastRaf} from '@helpers/schedulers';
import getLayoutWidth from '@helpers/dom/getLayoutWidth';
import isInSight from '@helpers/dom/isInSight';
import liteMode from '@helpers/liteMode';
import sequentialDom from '@helpers/sequentialDom';
import {afterTransition, AnimatedSuper, AnimatedSuperIndex} from '@components/animatedSuper';

function writeText(element: HTMLElement, text: string) {
  if(element.textContent !== text) {
    element.textContent = text;
  }
}

export interface AnimatedCounterOptions {
  reverse?: boolean;
  duration?: number;
  prefix?: string;
  calculateWidth?: ((text: string) => number) | true;
}

export class AnimatedCounter {
  static EMPTY_INDEX = -1;
  static BASE_CLASS = 'animated-counter';
  container: HTMLElement;
  decimals: {
    container: HTMLElement,
    placeholder: HTMLElement,
    animatedSuper: AnimatedSuper
  }[] = [];
  prefixContainer?: HTMLElement;
  previousNumber = 0;
  previousText = '0';
  cancelClear: () => void;
  private prepared: {text: string, flips: (() => void)[]};

  prefix?: AnimatedCounterOptions['prefix'];
  reverse: AnimatedCounterOptions['reverse'];
  duration: AnimatedCounterOptions['duration'];
  calculateWidth?: AnimatedCounterOptions['calculateWidth'];

  constructor(options: AnimatedCounterOptions) {
    this.reverse = options.reverse;
    this.duration = options.duration ?? AnimatedSuper.DEFAULT_DURATION;
    this.container = document.createElement('div');
    this.container.className = AnimatedCounter.BASE_CLASS;
    this.calculateWidth = options.calculateWidth;

    if(this.calculateWidth) {
      this.container.classList.add('animated-counter-dynamic-width');
    }

    if(options.prefix) {
      const prefixContainer = document.createElement('div');
      prefixContainer.className = AnimatedCounter.BASE_CLASS + '-decimal-prefix';
      prefixContainer.innerText = this.prefix = options.prefix;
      this.container.append(prefixContainer);
      this.prefixContainer = prefixContainer;
    }
  }

  getDecimal(index: number) {
    if(this.decimals[index]) return this.decimals[index];
    const item = document.createElement('div');
    item.className = AnimatedCounter.BASE_CLASS + '-decimal';

    const placeholder = document.createElement('div');
    placeholder.className = AnimatedCounter.BASE_CLASS + '-decimal-placeholder';

    const animatedSuper = new AnimatedSuper({duration: this.duration});
    animatedSuper.container.className = AnimatedCounter.BASE_CLASS + '-decimal-wrapper';

    item.append(placeholder, animatedSuper.container);

    this.container.append(item);

    return this.decimals[index] = {container: item, placeholder, animatedSuper};
  }

  clear(length: number) {
    this.cancelClear?.();

    if(length >= this.decimals.length) {
      return;
    }

    this.cancelClear = afterTransition(this.container, this.duration, () => {
      const byDecimal = this.decimals.splice(length, this.decimals.length - length);
      byDecimal.forEach((decimal) => {
        decimal.container.remove();
      });
    });
  }

  setCount(number: number, noRaf?: boolean) {
    this.setText('' + number, number - this.previousNumber, noRaf);
    this.previousNumber = number;
  }

  /** Shows `text`, rolling each character that differs from the one in its place; `direction` is the sign of the change of the value behind it (`putText` puts a text in at once) */
  setText(text: string, direction: number, noRaf?: boolean) {
    if(this.prepare(text, direction)) {
      void this.container.offsetLeft;
    }

    this.commit(noRaf);
  }

  putText(text: string) {
    this.cancelClear?.();
    this.prepared = undefined;

    const chars = Array.from(text);
    chars.forEach((char, idx) => {
      const decimal = this.getDecimal(idx);
      decimal.animatedSuper.setRow(char).textContent = decimal.placeholder.textContent = char;
    });

    this.decimals.splice(chars.length).forEach((decimal) => {
      decimal.animatedSuper.destroy();
      decimal.container.remove();
    });

    this.previousText = text;
  }

  /** Readies the roll to `text` that `commit` makes; returns whether a coming character is new, and so has to be styled before the commit (`setText` reflows for it; a caller readying many counters can wait a frame, `setRollingText`) */
  prepare(text: string, direction: number) {
    this.cancelClear?.();

    const fromTop = this.reverse ? direction < 0 : direction > 0;
    const previousChars = Array.from(this.previousText);
    const chars = Array.from(text);
    const flips: (() => void)[] = [];
    let hasNewRows = false;
    const ready = (animatedSuper: AnimatedSuper, index: AnimatedSuperIndex, previousIndex: AnimatedSuperIndex) => {
      if(index === previousIndex) {
        flips.push(() => animatedSuper.setNewRow(index));
        return;
      }

      hasNewRows = animatedSuper.prepare(index, previousIndex, fromTop) || hasNewRows;
      flips.push(() => animatedSuper.flip(index, previousIndex));
    };

    chars.forEach((char, idx) => {
      const {animatedSuper} = this.getDecimal(idx);
      writeText(animatedSuper.getRow(char, true), char);
      ready(animatedSuper, char, previousChars[idx] ?? AnimatedCounter.EMPTY_INDEX);
    });

    this.decimals.slice(chars.length).forEach(({animatedSuper, placeholder}) => {
      animatedSuper.getRow(AnimatedCounter.EMPTY_INDEX, true);
      ready(animatedSuper, AnimatedCounter.EMPTY_INDEX, placeholder.textContent);
    });

    this.prepared = {text, flips};
    return hasNewRows;
  }

  commit(noRaf?: boolean) {
    const {text, flips} = this.prepared;
    this.prepared = undefined;

    const chars = Array.from(text);
    chars.forEach((char, idx) => {
      writeText(this.decimals[idx].placeholder, char);
    });

    flips.forEach((flip) => flip());
    this.clear(chars.length);
    this.previousText = text;
    this.updateWidth(noRaf);
  }

  measureWidth() {
    const {calculateWidth} = this;
    if(typeof(calculateWidth) !== 'boolean') {
      return calculateWidth((this.prefix || '') + this.previousText);
    }

    // Keep fractional widths so the animated counter matches the plain text it replaces.
    let width = this.prefixContainer ? getLayoutWidth(this.prefixContainer) : 0;
    for(let i = 0, length = Array.from(this.previousText).length; i < length; ++i) {
      width += getLayoutWidth(this.decimals[i].container);
    }

    return width;
  }

  setWidth(width: number) {
    this.container.style.setProperty('--animated-counter-width', width + 'px');
  }

  updateWidth(noRaf?: boolean) {
    if(!this.calculateWidth) {
      return;
    }

    if(noRaf) {
      this.setWidth(this.measureWidth());
      return;
    }

    let width: number;
    sequentialDom.measure(() => width = this.measureWidth());
    sequentialDom.mutate(() => this.setWidth(width));
  }

  destroy() {
    this.cancelClear?.();
    this.decimals.forEach((decimal) => {
      decimal.animatedSuper.destroy();
    });
  }
}

type RollingText = {
  counter: AnimatedCounter,
  label: HTMLElement,
  text: string,
  version: number,
  isSeeded: boolean,
  timeout: number
};

const rollingTexts: WeakMap<HTMLElement, RollingText> = new WeakMap();
let readied: Set<HTMLElement> = new Set();

function settle(element: HTMLElement, rolling: RollingText) {
  clearTimeout(rolling.timeout);
  rolling.counter.destroy();
  rollingTexts.delete(element);
  element.classList.remove('is-rolling');
  element.textContent = rolling.text;
}

function commitRolls(batch: [HTMLElement, RollingText, number][]) {
  const isCurrent = ([element, rolling, version]: typeof batch[0]) => {
    return rollingTexts.get(element) === rolling && rolling.version === version;
  };

  let reads: {inSight: boolean, width?: number}[];
  sequentialDom.measure(() => {
    batch = batch.filter(isCurrent);
    reads = batch.map(([element, rolling]) => {
      const inSight = isInSight(element);
      return {inSight, width: inSight && rolling.isSeeded ? rolling.counter.measureWidth() : undefined};
    });
  });

  sequentialDom.mutate(() => batch.forEach((entry, i) => {
    const [element, rolling] = entry;
    if(!isCurrent(entry)) {
      return;
    }

    const {inSight, width} = reads[i];
    if(!inSight) {
      settle(element, rolling);
      return;
    }

    if(width !== undefined) {
      rolling.counter.setWidth(width);
      rolling.isSeeded = false;
    }

    rolling.counter.commit();
    rolling.timeout = window.setTimeout(() => settle(element, rolling), rolling.counter.duration + 100);
  }));
}

export function setRollingText({element, text, direction, animate}: {
  element: HTMLElement,
  text: string,
  direction: number,
  animate: boolean
}) {
  let rolling = rollingTexts.get(element);
  if(text === (rolling ? rolling.text : element.textContent)) {
    return;
  }

  if(!animate || document.hidden || !element.isConnected || !liteMode.isAvailable('motion')) {
    if(rolling) {
      rolling.text = text;
      settle(element, rolling);
    } else {
      element.textContent = text;
    }

    return;
  }

  if(rolling) {
    clearTimeout(rolling.timeout);
  } else {
    const counter = new AnimatedCounter({reverse: true, calculateWidth: true});
    counter.container.setAttribute('aria-hidden', 'true');
    counter.putText(element.textContent);
    const label = document.createElement('span');
    label.className = 'sr-only';
    element.replaceChildren(counter.container, label);
    element.classList.add('is-rolling');
    rollingTexts.set(element, rolling = {counter, label, text, version: 0, isSeeded: true, timeout: 0});
  }

  rolling.counter.prepare(text, direction);
  rolling.label.textContent = rolling.text = text;
  ++rolling.version;

  const isScheduled = !!readied.size;
  readied.add(element);
  if(isScheduled) {
    return;
  }

  fastRaf(() => {
    const batch: [HTMLElement, RollingText, number][] = [];
    readied.forEach((element) => {
      const rolling = rollingTexts.get(element);
      if(rolling) batch.push([element, rolling, rolling.version]);
    });

    readied = new Set();
    // * from the next frame on, not to join a flush of this one, before the render
    fastRaf(() => commitRolls(batch));
  });
}
