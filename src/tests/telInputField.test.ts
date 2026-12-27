// @vitest-environment ./src/tests/domEnv.ts
const env = vi.hoisted(() => {
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  return {mobile: false};
});
vi.mock('@environment/userAgent', async(importOriginal) => {
  const original = await importOriginal<typeof import('@environment/userAgent')>();
  return {...original, get IS_APPLE_MOBILE() {
    return env.mobile;
  }};
});

// * jsdom has `ontouchstart` but no `isContentEditable`: the caret would be left alone, as in a field without focus
vi.mock('@environment/touchSupport', () => ({default: false}));

import TelInputField from '@components/telInputField';
import I18n from '@lib/langPack';

const digits = (value: string) => value.replace(/\D/g, '');

function mount(value = '+1 234 567 8901') {
  const field = new TelInputField();
  document.body.append(field.container);
  field.value = value;
  return field;
}

/** What the browser leaves in the field, with the caret at `caret` */
function type(field: TelInputField, text: string, caret = text.length, inputType = 'insertText') {
  field.input.textContent = text;
  const node = field.input.firstChild || field.input;
  document.getSelection()!.collapse(node, caret);
  field.input.dispatchEvent(new InputEvent('input', {bubbles: true, inputType}));
}

afterEach(() => {
  env.mobile = false;
  document.body.replaceChildren();
});

describe('the phone field', () => {
  test.each([['cleared', '', ''], ['typed over', '5', '5']])('on an iPhone, stays %s', (_name, typed, left) => {
    env.mobile = true;
    const field = mount();
    expect(digits(field.value)).toBe('12345678901');
    type(field, typed);
    expect(digits(field.value)).toBe(left);
  });

  test('keeps the caret where a digit was erased from the middle', () => {
    const field = mount();
    const value = field.value;
    const at = value.indexOf('5');
    type(field, value.slice(0, at) + value.slice(at + 1), at);

    const selection = document.getSelection()!;
    expect(digits(field.value)).toBe('1234678901');
    expect(digits(field.value.slice(0, selection.focusOffset))).toBe('1234');
  });

  test.each([
    ['Backspace', 'deleteContentBackward', '1236789'],
    ['Delete', 'deleteContentForward', '1234569']
  ])('goes on erasing with %s across the groups', (_name, inputType, left) => {
    const field = mount('+1 234 567 89');
    // * right after the 5 for one, right before the 7 for the other
    let caret = inputType === 'deleteContentBackward' ? field.value.indexOf('5') + 1 : field.value.indexOf('7');
    for(let i = 0; i < 2; ++i) {
      const value = field.value;
      const at = inputType === 'deleteContentBackward' ? caret - 1 : caret;
      type(field, value.slice(0, at) + value.slice(at + 1), at, inputType);
      caret = document.getSelection()!.focusOffset;
    }
    expect(digits(field.value)).toBe(left);
  });

  test('leaves the caret at the end of what is typed there', () => {
    const field = mount('+1 23');
    type(field, field.value + '4');
    expect(document.getSelection()!.isCollapsed).toBe(true);
    expect(digits(field.value)).toBe('1234');
    const range = document.createRange();
    range.selectNodeContents(field.input);
    range.setStart(document.getSelection()!.focusNode!, document.getSelection()!.focusOffset);
    expect(range.toString()).toBe('');
  });

  test.each(['۱۲۳۴', '١٢٣٤', '１２３４'])('takes the digits of any keyboard: %s', (typed) => {
    const field = mount('');
    type(field, '+' + typed);
    expect(digits(field.value)).toBe('1234');
  });

  /** Pastes over the text from `from` to `to`, as the browser does: the raw text goes in between the two events */
  function paste(field: TelInputField, text: string, from: number, to: number) {
    const value = field.value;
    const range = document.createRange();
    const node = field.input.firstChild!;
    range.setStart(node, from);
    range.setEnd(node, to);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    field.input.dispatchEvent(Object.assign(new Event('paste', {bubbles: true}), {clipboardData: {getData: () => text}}));
    type(field, value.slice(0, from) + text + value.slice(to), from + text.length, 'insertFromPaste');
  }

  test('a number pasted over the whole selected one takes its place', () => {
    const field = mount();
    paste(field, '49 151 23456789', 0, field.value.length);
    expect(digits(field.value)).toBe('4915123456789');
  });

  test.each(['999', '099'])('a part pasted over a selected part takes its place: %s', (part) => {
    const field = mount();
    const from = field.value.indexOf('567');
    paste(field, part, from, from + 3);
    expect(digits(field.value)).toBe(`1234${part}8901`);
  });

  test('a local number pasted after the country\'s code goes on after it', () => {
    I18n.countriesList.push({_: 'help.country', iso2: 'DE', default_name: 'Germany', pFlags: {}, country_codes: [{_: 'help.countryCode', country_code: '49'}]});
    const field = mount('+49');
    paste(field, '0151 23456789', field.value.length, field.value.length);
    expect(digits(field.value)).toBe('4915123456789');
  });
});
