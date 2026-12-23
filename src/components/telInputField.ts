import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import {IS_APPLE, IS_ANDROID, IS_APPLE_MOBILE} from '@environment/userAgent';
import {HelpCountry, HelpCountryCode} from '@layer';
import InputField, {InputFieldOptions} from '@components/inputField';

// Longest number accepted, in digits (tdesktop: kMaxPhoneCodeLength + kMaxPhoneTailLength); only cuts off junk input.
const MAX_DIGITS = 4 + 32;

export default class TelInputField extends InputField {
  private pasted = false;
  private pastedValue: string;
  public lastValue = '';

  constructor(options: InputFieldOptions & {
    onInput?: (formatted: ReturnType<typeof formatPhoneNumber>) => void
  } = {}) {
    super({
      label: 'Contacts.PhoneNumber.Placeholder',
      name: 'phone',
      ...options
    });

    this.container.classList.add('input-field-phone');

    const telEl = this.input;
    // a phone number reads left to right in any language; the label keeps the layout's side
    telEl.dir = 'ltr';
    if(telEl instanceof HTMLInputElement) {
      telEl.type = 'tel';
      telEl.autocomplete = 'rr55RandomRR55' as any;
    } else {
      telEl.inputMode = 'decimal';

      const pixelRatio = window.devicePixelRatio;
      if(pixelRatio > 1) {
        let letterSpacing: number;
        if(IS_APPLE) {
          letterSpacing = pixelRatio * -.16;
        } else if(IS_ANDROID) {
          letterSpacing = 0;
        }

        telEl.style.setProperty('--letter-spacing', letterSpacing + 'px');
      }

      const originalFunc = this.setValueSilently.bind(this);
      this.setValueSilently = (value) => {
        originalFunc(value);
        placeCaretAtEnd(this.input, true);
      };
    }

    telEl.addEventListener('input', () => {
      telEl.classList.remove('error');

      if(this.pastedValue !== undefined) {
        this.setValueSilently(this.pastedValue);
        this.pastedValue = undefined;
      }

      const digits = this.value.replace(/\D/g, '');
      if(digits.length > MAX_DIGITS) {
        this.setValueSilently('+' + digits.slice(0, MAX_DIGITS));
      }

      const value = this.value;
      const diff = Math.abs(value.length - this.lastValue.length);
      if(diff > 1 && !this.pasted && IS_APPLE_MOBILE) {
        this.setValueSilently(this.lastValue + value);
      }

      this.pasted = false;

      this.setLabel();

      let formattedPhoneNumber: ReturnType<typeof formatPhoneNumber>;
      let formatted: string, country: HelpCountry, countryCode: HelpCountryCode, leftPattern = '';
      if(this.value.replace(/\++/, '+') === '+') {
        this.setValueSilently('+');
      } else {
        formattedPhoneNumber = formatPhoneNumber(this.value);
        formatted = formattedPhoneNumber.formatted;
        country = formattedPhoneNumber.country;
        leftPattern = formattedPhoneNumber.leftPattern;
        countryCode = formattedPhoneNumber.code;
        this.setValueSilently(this.lastValue = formatted ? '+' + formatted : '');
      }

      telEl.dataset.leftPattern = leftPattern;

      options.onInput && options.onInput(formattedPhoneNumber);
    });

    telEl.addEventListener('paste', (e) => {
      this.pasted = true;

      const clipboard = e.clipboardData?.getData('text/plain');
      const pastedDigits = clipboard?.replace(/\D/g, '');
      if(!pastedDigits) {
        return;
      }

      // `preventDefault()` does NOT stop a contentEditable from inserting the raw clipboard text, so the country-code-aware value is stashed here and applied in the `input` handler that follows.
      if(clipboard.trimStart().startsWith('+') || pastedDigits.startsWith('00')) {
        this.pastedValue = '+' + (pastedDigits.startsWith('00') ? pastedDigits.slice(2) : pastedDigits);
      } else {
        const currentDigits = this.value.replace(/\D/g, '');
        this.pastedValue = '+' + currentDigits + (currentDigits ? pastedDigits.replace(/^0/, '') : pastedDigits);
      }
    });

    telEl.addEventListener('keypress', (e) => {
      const key = e.key;
      if(/\D/.test(key) && !(e.metaKey || e.ctrlKey) && key !== 'Backspace' && !(key === '+' && e.shiftKey)) {
        e.preventDefault();
        return false;
      }
    });
  }
}
