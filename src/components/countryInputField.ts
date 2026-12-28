import IS_EMOJI_SUPPORTED from '@environment/emojiSupport';
import attachListNavigation from '@helpers/dom/attachListNavigation';
import cancelEvent from '@helpers/dom/cancelEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpTag from '@helpers/dom/findUpTag';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import fastSmoothScroll, {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import isRTL from '@helpers/string/isRTL';
import {randomLong} from '@helpers/random';
import WeakRefSet from '@helpers/weakRefSet';
import {HelpCountry, HelpCountryCode} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope from '@lib/rootScope';
import {getCountryEmoji} from '@vendor/emoji';
import InputField, {InputFieldOptions, InputFieldValue} from '@components/inputField';
import Scrollable from '@components/scrollable';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import removeAccents from '@helpers/string/removeAccents';

let countries: HelpCountry.helpCountry[];
const instances = new WeakRefSet<CountryInputField>();
const setCountries = () => {
  countries = I18n.countriesList
  .filter((country) => !country.pFlags?.hidden)
  .sort((a, b) => (a.name || a.default_name).localeCompare(b.name || b.default_name));
};

let init: (() => void) | undefined = () => {
  init = undefined;
  setCountries();
  rootScope.addEventListener('language_apply', () => {
    setCountries();
    instances.forEachLive((instance) => instance.updateDirection());
  });
};

const VIRTUAL_COUNTRIES = new Set(['FT']);
let countryOptionsIdSeed = 0;

/** Case goes first: `removeAccents` folds `Ə` to `e` but keeps `ə`, so the two would not meet */
export const foldCountryName = (name: string) => removeAccents(name.toLowerCase());

export function filterCountries(value: string, excludeVirtual?: boolean) {
  init?.();

  value = foldCountryName(value);
  const filtered = countries.filter((c) => {
    if(excludeVirtual && VIRTUAL_COUNTRIES.has(c.iso2)) {
      return false;
    }

    const names = [
      c.name,
      c.default_name,
      c.iso2
    ].filter((name): name is string => !!name);

    for(const name of [...names]) {
      const abbr = name.split(' ').filter((word) => /\w/.test(word)).map((word) => word[0]).join('');
      if(abbr.length > 1) {
        names.push(abbr);
      }
    }

    const good = names.some((str) => foldCountryName(str).includes(value));
    return good;
  });

  return filtered;
}

export function sortCountries(countries: HelpCountry.helpCountry[]) {
  return countries.sort((a, b) => (a.name || a.default_name).localeCompare(b.name || b.default_name));
}

export default class CountryInputField extends InputField {
  private lastCountrySelected: HelpCountry | undefined;
  private lastCountryCodeSelected: HelpCountryCode | undefined;

  private hideTimeout: number | undefined;
  private selectWrapper: HTMLElement;

  private liMap: Map<string, HTMLLIElement[]>;
  private stopNavigation: (() => void) | undefined;
  private navigationItem: NavigationItem | undefined;
  private isSimulatingInput: boolean | undefined;

  constructor(public options: InputFieldOptions & {
    onCountryChange?: (country?: HelpCountry.helpCountry, code?: HelpCountryCode.helpCountryCode) => void,
    noPhoneCodes?: boolean
  } = {}) {
    super({
      label: 'Country',
      name: randomLong(),
      ...options
    });

    init?.();

    this.liMap = new Map();

    this.container.classList.add('input-select');

    const selectWrapper = this.selectWrapper = document.createElement('div');
    selectWrapper.classList.add('select-wrapper', 'z-depth-3', 'hide');

    const arrowDown = document.createElement('span');
    arrowDown.classList.add('arrow', 'arrow-down');
    this.container.append(arrowDown);

    const selectList = document.createElement('ul');
    selectList.id = 'country-options-' + (++countryOptionsIdSeed);
    selectList.setAttribute('role', 'listbox');
    selectWrapper.appendChild(selectList);

    this.input.setAttribute('role', 'combobox');
    this.input.removeAttribute('aria-multiline');
    this.input.setAttribute('aria-autocomplete', 'list');
    this.input.setAttribute('aria-controls', selectList.id);
    this.input.setAttribute('aria-expanded', 'false');
    instances.track(this);
    this.updateDirection();
    this.input.addEventListener('input', () => {
      this.updateDirection();
      // a country chosen or set by the code is not typed: it filters nothing
      if(!this.isSimulatingInput) {
        filterOptions();
        showPicker();
      }
    });

    const scroll = new Scrollable(selectWrapper);

    const initSelect = () => {
      countries.forEach((c) => {
        if(options.noPhoneCodes && VIRTUAL_COUNTRIES.has(c.iso2)) {
          return;
        }

        const emoji = getCountryEmoji(c.iso2);

        const liArr: Array<HTMLLIElement> = [];
        for(let i = 0, length = Math.min(c.country_codes.length, options.noPhoneCodes ? 1 : Infinity); i < length; ++i) {
          const countryCode = c.country_codes[i];
          const li = document.createElement('li');
          li.id = `${selectList.id}-${c.iso2}-${i}`;
          li.setAttribute('role', 'option');
          li.setAttribute('aria-selected', 'false');

          const wrapped = wrapEmojiText(emoji);
          if(IS_EMOJI_SUPPORTED) {
            const spanEmoji = document.createElement('span');
            setInnerHTML(spanEmoji, wrapped);
            li.append(spanEmoji);
          } else {
            setInnerHTML(li, wrapped);
          }

          const el = i18n(c.default_name as any);
          el.dataset.defaultName = c.default_name;
          li.append(el);

          if(!options.noPhoneCodes) {
            const span = document.createElement('span');
            span.classList.add('phone-code');
            // the code reads left to right ("+44") inside a cell that keeps the layout's side
            const code = document.createElement('span');
            code.dir = 'ltr';
            code.textContent = '+' + countryCode.country_code;
            span.append(code);
            li.appendChild(span);
          }

          liArr.push(li);
          selectList.append(li);
        }

        this.liMap.set(c.iso2, liArr);
      });

      selectList.addEventListener('mousedown', (e) => {
        if(e.button !== 0) {
          return;
        }

        const target = findUpTag(e.target, 'LI');
        if(target) {
          this.selectCountryByTarget(target);
        }
      });

      this.container.appendChild(selectWrapper);
    };

    initSelect();

    const isPickerOpen = () => selectWrapper.classList.contains('active');

    const filterOptions = () => {
      this.stopNavigation?.();
      const filtered = new Set(filterCountries(this.value).map((c) => c.iso2));
      this.liMap.forEach((arr, iso2) => {
        arr.forEach((li) => li.classList.toggle('hide', !!filtered.size && !filtered.has(iso2)));
      });
    };

    const showPicker = () => {
      if(isPickerOpen()) return;

      clearTimeout(this.hideTimeout);
      this.hideTimeout = undefined;

      selectWrapper.classList.remove('hide');
      selectWrapper.inert = false;
      void selectWrapper.offsetWidth;
      selectWrapper.classList.add('active');
      this.input.setAttribute('aria-expanded', 'true');

      // Escape has to close the list and stop there. The dialog around it reads
      // the key from a capture-phase listener on the document, so a listener of
      // ours never gets the chance to hold it back — the navigation stack is
      // where a closable layer says it is on top.
      this.navigationItem = {
        type: 'autocomplete-helper',
        onEscape: (e) => !isImeKeyEvent(e),
        noBlurOnPop: true,
        // returning nothing lets the item be popped: a second Escape then
        // reaches the dialog, as it would if the list had never been open
        onPop: () => {
          this.hidePicker();
        }
      };
      appNavigationController.pushItem(this.navigationItem);

      setTimeout(() => {
        if(!mouseDownHandlerAttached) {
          this.input.ownerDocument.addEventListener('mousedown', onMouseDown, {capture: true});
          mouseDownHandlerAttached = true;
        }
      }, 0);
    };

    const showEveryOption = () => {
      this.liMap.forEach((arr) => arr.forEach((li) => li.classList.remove('hide')));
      showPicker();
      this.select();

      fastSmoothScroll({
        container: findUpClassName(this.container, 'scrollable-y'),
        element: this.input,
        position: 'start',
        margin: 4
      });
    };

    this.input.addEventListener('focus', showEveryOption);
    // Escape and Enter close the list and may leave the focus here
    this.input.addEventListener('click', () => {
      if(!isPickerOpen()) showEveryOption();
    });
    this.input.addEventListener('blur', (e) => {
      // a screen reader moves the focus on with neither a Tab nor a press to close the list
      if(e.relatedTarget && !this.container.contains(e.relatedTarget as Node)) this.hidePicker();
    });

    let mouseDownHandlerAttached = false;
    const onMouseDown = (e: MouseEvent) => {
      if(findUpClassName(e.target, 'input-select')) {
        return;
      }
      if(e.target === this.input) {
        return;
      }

      this.hidePicker();
      this.input.ownerDocument.removeEventListener('mousedown', onMouseDown, {capture: true});
      mouseDownHandlerAttached = false;
    };

    const startNavigation = () => {
      const selected = selectList.querySelector('[aria-selected="true"]');
      selected?.setAttribute('aria-selected', 'false');
      // it begins at the first option, and scrolls only to those after it
      fastSmoothScrollToStart(scroll.container, 'y', 0);

      let active: Element | undefined;
      const {detach} = attachListNavigation({
        list: selectList,
        type: 'y',
        itemSelector: ':not(.hide)',
        ignoreTab: true,
        onSelect: (option) => this.selectCountryByTarget(option as HTMLElement),
        onTargetChange: (option) => {
          active = option;
          this.input.setAttribute('aria-activedescendant', option.id);
        }
      });

      this.stopNavigation = () => {
        this.stopNavigation = undefined;
        detach();
        selectList.classList.remove('navigable-list');
        active?.classList.remove('active');
        active?.setAttribute('aria-selected', 'false');
        selected?.setAttribute('aria-selected', 'true');
        this.input.removeAttribute('aria-activedescendant');
      };
    };

    this.input.addEventListener('keydown', (e) => {
      if(isImeKeyEvent(e)) {
        return;
      }

      if(e.key === 'Enter') {
        const filtered = filterCountries(this.value);
        if(filtered.length !== 1 || e.ctrlKey) {
          return;
        }

        cancelEvent(e);
        this.selectCountryByIso2(filtered[0].iso2);
      } else if(e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // Only the first arrow gets here, the navigation it starts takes the next ones on the document. Not
        // started with the list: its highlight stays where the pointer left it, which a mouse alone never had here.
        cancelEvent(e);
        if(!isPickerOpen()) showEveryOption();
        this.stopNavigation?.();
        startNavigation();
      } else if(e.key === 'Tab' && isPickerOpen()) {
        this.hidePicker();
      }
    });

    arrowDown.addEventListener('mousedown', (e) => {
      const isFocused = this.input.matches(':focus');
      if(isFocused && isPickerOpen()) {
        this.hidePicker();
        this.input.blur();
      } else {
        e.cancelBubble = true;
        e.preventDefault();
        if(isFocused) showEveryOption();
        else this.input.focus();
      }
    });
  }

  public getSelected() {
    return {country: this.lastCountrySelected, code: this.lastCountryCodeSelected};
  }

  public hidePicker = () => {
    if(this.hideTimeout !== undefined) return;
    this.stopNavigation?.();
    if(this.navigationItem) {
      appNavigationController.removeItem(this.navigationItem);
      this.navigationItem = undefined;
    }
    // At once, not when the fade is over: the Tab that closes the list moves on right after, and
    // the list (a scroller Chrome makes focusable) would take the focus and then vanish under it.
    this.selectWrapper.inert = true;
    this.input.setAttribute('aria-expanded', 'false');
    this.selectWrapper.classList.remove('active');
    this.hideTimeout = window.setTimeout(() => {
      this.selectWrapper.classList.add('hide');
      this.hideTimeout = undefined;
    }, 200);
  }

  public selectCountryByTarget = (target: HTMLElement) => {
    this.stopNavigation?.();
    this.selectWrapper.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false');
    target.setAttribute('aria-selected', 'true');

    const defaultName = target.querySelector<HTMLElement>('[data-default-name]')?.dataset.defaultName;
    const phoneCodeEl = target.querySelector<HTMLElement>('.phone-code');
    const phoneCode = phoneCodeEl?.innerText;
    const countryCode = phoneCode && phoneCode.replace(/\D/g, '');

    this.value = i18n(defaultName as any);
    this.lastCountrySelected = countries.find((c) => c.default_name === defaultName);
    this.lastCountryCodeSelected = countryCode ? this.lastCountrySelected?.country_codes.find((_countryCode) => _countryCode.country_code === countryCode) : undefined;

    this.options.onCountryChange?.(this.lastCountrySelected, this.lastCountryCodeSelected);
    this.hidePicker();
  }

  public selectCountryByIso2(iso2: string) {
    const li = this.liMap.get(iso2)?.[0];
    if(li) {
      this.selectCountryByTarget(li);
    }
  }

  public updateDirection() {
    // * explicit dir avoids `.is-rtl [dir="auto"]` (`direction: rtl; unicode-bidi: plaintext`), where WebKit swaps inline padding for LTR text
    const text = this.value;
    if(!text) {
      this.input.removeAttribute('dir');
    } else {
      this.input.dir = isRTL(text) ? 'rtl' : 'ltr';
    }
  }

  public override simulateInputEvent() {
    this.isSimulatingInput = true;
    super.simulateInputEvent();
    this.isSimulatingInput = false;
  }

  public override setValueSilently(value: InputFieldValue, fromSet?: boolean) {
    super.setValueSilently(value, fromSet);
    if(!fromSet) this.updateDirection();
  }

  public override(country?: HelpCountry, code?: HelpCountryCode, countryName?: string) {
    this.setValueSilently(country ? i18n(country.default_name as any) : countryName ?? '');
    this.lastCountrySelected = country;
    this.lastCountryCodeSelected = code;
    this.options.onCountryChange?.(this.lastCountrySelected, this.lastCountryCodeSelected);
  }
}
