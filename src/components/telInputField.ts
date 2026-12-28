import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {fixLocalDigits} from '@helpers/string/buggedNumbers';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import {IS_APPLE, IS_ANDROID, IS_APPLE_MOBILE} from '@environment/userAgent';
import InputField, {InputFieldOptions} from '@components/inputField';

// Longest number accepted, in digits (tdesktop: kMaxPhoneCodeLength + kMaxPhoneTailLength); only cuts off junk input.
const MAX_DIGITS = 4 + 32;

export default class TelInputField extends InputField {
  private pasted = false;
  private pastedValue: string | undefined;
  public lastValue = '';

  constructor(options: InputFieldOptions & {
    onInput?: (formatted: ReturnType<typeof formatPhoneNumber> | undefined) => void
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
        let letterSpacing: number | undefined;
        if(IS_APPLE) {
          letterSpacing = pixelRatio * -.16;
        } else if(IS_ANDROID) {
          letterSpacing = 0;
        }

        if(letterSpacing !== undefined) {
          telEl.style.setProperty('--letter-spacing', letterSpacing + 'px');
        }
      }

      const originalFunc = this.setValueSilently.bind(this);
      this.setValueSilently = (value) => {
        originalFunc(value);
        placeCaretAtEnd(this.input, true);
      };
    }

    telEl.addEventListener('input', (e) => {
      telEl.classList.remove('error');
      const digitsAfterCaret = this.pastedValue === undefined ? this.countDigitsAfterCaret() : 0;

      if(this.pastedValue !== undefined) {
        this.setValueSilently(this.pastedValue);
        this.pastedValue = undefined;
      }

      const digits = fixLocalDigits(this.value).replace(/\D/g, '');
      if(digits.length > MAX_DIGITS) {
        this.setValueSilently('+' + digits.slice(0, MAX_DIGITS));
      }

      const value = this.value;
      // * autofill comes without a paste event; a number cut short or typed over comes shorter
      if(value.length - this.lastValue.length > 1 && !this.pasted && IS_APPLE_MOBILE) {
        this.setValueSilently(this.lastValue + value);
      }

      this.pasted = false;

      this.setLabel();

      let formattedPhoneNumber: ReturnType<typeof formatPhoneNumber> | undefined;
      let leftPattern = '';
      if(this.value.replace(/\++/, '+') === '+') {
        this.setValueSilently('+');
      } else {
        formattedPhoneNumber = formatPhoneNumber(fixLocalDigits(this.value));
        const {formatted} = formattedPhoneNumber;
        leftPattern = formattedPhoneNumber.leftPattern;
        this.setValueSilently(this.lastValue = formatted ? '+' + formatted : '');
      }

      if(digitsAfterCaret) this.placeCaretBeforeDigits(digitsAfterCaret, (e as InputEvent).inputType === 'deleteContentForward');

      telEl.dataset.leftPattern = leftPattern;

      options.onInput?.(formattedPhoneNumber);
    });

    telEl.addEventListener('paste', (e) => {
      this.pasted = true;

      const clipboard = fixLocalDigits(e.clipboardData?.getData('text/plain') || '');
      const pastedDigits = clipboard.replace(/\D/g, '');
      if(!clipboard || !pastedDigits) {
        return;
      }

      // `preventDefault()` does NOT stop a contentEditable from inserting the raw clipboard text, so the country-code-aware value is stashed here and applied in the `input` handler that follows.
      if(clipboard.trimStart().startsWith('+') || pastedDigits.startsWith('00')) {
        this.pastedValue = '+' + (pastedDigits.startsWith('00') ? pastedDigits.slice(2) : pastedDigits);
      } else {
        // * what is selected is typed over; with nothing selected the number goes on, wherever the caret is
        const {selected, after} = this.countSelectedDigits();
        const currentDigits = fixLocalDigits(this.value).replace(/\D/g, '');
        const end = selected ? currentDigits.length - after : currentDigits.length;
        const before = currentDigits.slice(0, end - selected);
        // * a national number has a zero in front that is not dialled after the country's code
        const followsCountryCode = !!before && formatPhoneNumber('+' + before).code?.country_code === before;
        this.pastedValue = '+' + before + (followsCountryCode ? pastedDigits.replace(/^0/, '') : pastedDigits) + currentDigits.slice(end);
      }
    });

    telEl.addEventListener('keypress', (e) => {
      const key = e.key;
      if(/\D/.test(fixLocalDigits(key)) && !(e.metaKey || e.ctrlKey) && key !== 'Backspace' && !(key === '+' && e.shiftKey)) {
        e.preventDefault();
        return false;
      }
    });
  }

  private countDigitsAfterCaret() {
    const selection = this.input.ownerDocument.defaultView?.getSelection();
    if(!selection?.focusNode || !this.input.contains(selection.focusNode)) return 0;

    const range = this.input.ownerDocument.createRange();
    range.selectNodeContents(this.input);
    range.setStart(selection.focusNode, selection.focusOffset);
    return fixLocalDigits(range.toString()).replace(/\D/g, '').length;
  }

  private countSelectedDigits() {
    const selection = this.input.ownerDocument.defaultView?.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    if(!range || !this.input.contains(range.commonAncestorContainer)) return {selected: 0, after: 0};

    const rest = this.input.ownerDocument.createRange();
    rest.selectNodeContents(this.input);
    rest.setStart(range.endContainer, range.endOffset);
    const count = (range: Range) => fixLocalDigits(range.toString()).replace(/\D/g, '').length;
    return {selected: count(range), after: count(rest)};
  }

  // * counted from the end, as the country's code can be added in front
  private placeCaretBeforeDigits(count: number, forward: boolean) {
    const text = this.input.firstChild;
    if(!(text instanceof Text)) return;

    let offset = text.data.length;
    while(offset && count) {
      if(/\d/.test(text.data[--offset])) --count;
    }

    // * on the near side of a separator the format puts back, or erasing would stop at it for good
    while(!forward && offset && /[^\d+]/.test(text.data[offset - 1])) --offset;

    this.input.ownerDocument.defaultView?.getSelection()?.collapse(text, offset);
  }
}
