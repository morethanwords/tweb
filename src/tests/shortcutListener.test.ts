// @vitest-environment ./src/tests/domEnv.ts
import {appleEnv} from '@/tests/mocks/userAgent';
import {addShortcutListener} from '@helpers/shortcutListener';
import pressKey from '@/tests/helpers/pressKey';

type Press = {
  key: string,
  code: string,
  ctrlKey?: boolean,
  altKey?: boolean,
  metaKey?: boolean,
  shiftKey?: boolean,
  modifierAltGraph?: boolean
};

function press(combos: string[], init: Press) {
  const fired: string[] = [];
  const remove = addShortcutListener(combos, (combo) => fired.push(combo));
  const event = pressKey(document, init.key, init);
  remove();
  return {fired, prevented: event.defaultPrevented};
}

const SEARCH = ['mod+f', 'alt+f', 'meta+f'];

describe('shortcut listener', () => {
  afterEach(() => {
    appleEnv.isApple = false;
  });

  test('a Latin layout matches by the letter it types', () => {
    expect(press(SEARCH, {key: 'f', code: 'KeyF', ctrlKey: true})).toEqual({fired: ['mod+f'], prevented: true});
    expect(press(SEARCH, {key: 'f', code: 'KeyY', ctrlKey: true}).fired).toEqual(['mod+f']);
    expect(press(SEARCH, {key: 'u', code: 'KeyF', ctrlKey: true})).toEqual({fired: [], prevented: false});
  });

  test('a non-Latin layout matches by the key\'s place', () => {
    for(const key of ['а', 'А', 'φ', 'כ', 'ب', 'ㄹ']) {
      expect(press(SEARCH, {key, code: 'KeyF', ctrlKey: true}), key).toEqual({fired: ['mod+f'], prevented: true});
    }

    // * a Thai vowel sign, two Arabic letters of one key, the Turkish ı
    for(const key of ['ิ', 'لا', 'ı']) {
      expect(press(SEARCH, {key, code: 'KeyF', ctrlKey: true}).fired, key).toEqual(['mod+f']);
    }

    expect(press(SEARCH, {key: 'а', code: 'KeyF', altKey: true}).fired).toEqual(['alt+f']);

    appleEnv.isApple = true;
    expect(press(SEARCH, {key: 'а', code: 'KeyF', metaKey: true}).fired).toEqual(['mod+f']);
  });

  test('on a Mac the app takes Cmd and leaves Ctrl with a letter to the text it is typed in', () => {
    appleEnv.isApple = true;
    expect(press(SEARCH, {key: 'f', code: 'KeyF', ctrlKey: true})).toEqual({fired: [], prevented: false});
    expect(press(SEARCH, {key: 'f', code: 'KeyF', metaKey: true})).toEqual({fired: ['mod+f'], prevented: true});
    expect(press(['mod+0', 'meta+0'], {key: '0', code: 'Digit0', ctrlKey: true})).toEqual({fired: [], prevented: false});

    appleEnv.isApple = false;
    expect(press(['mod+0', 'meta+0'], {key: '0', code: 'Digit0', ctrlKey: true}).fired).toEqual(['mod+0']);
  });

  test('a non-Latin letter typed with AltGr or Option is text, not a shortcut', () => {
    expect(press(SEARCH, {key: 'ѓ', code: 'KeyF', ctrlKey: true, altKey: true, modifierAltGraph: true}))
    .toEqual({fired: [], prevented: false});
    expect(press(SEARCH, {key: 'ѓ', code: 'KeyF', modifierAltGraph: true})).toEqual({fired: [], prevented: false});

    appleEnv.isApple = true;
    expect(press(SEARCH, {key: 'ѓ', code: 'KeyF', altKey: true})).toEqual({fired: [], prevented: false});
  });

  test('a non-Latin letter on another key does not match', () => {
    expect(press(SEARCH, {key: 'в', code: 'KeyD', ctrlKey: true})).toEqual({fired: [], prevented: false});
  });

  test('a symbol typed on the key does not match', () => {
    expect(press(SEARCH, {key: '[', code: 'KeyF', ctrlKey: true, altKey: true})).toEqual({fired: [], prevented: false});
    expect(press(SEARCH, {key: 'ƒ', code: 'KeyF', altKey: true})).toEqual({fired: [], prevented: false});
  });

  test('one more modifier makes another shortcut, the browser\'s or the system\'s', () => {
    expect(press(SEARCH, {key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true})).toEqual({fired: [], prevented: false});
    expect(press(['Ctrl+KeyL'], {key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true}).fired).toEqual([]);
    expect(press(['Ctrl+Shift+KeyL'], {key: 'L', code: 'KeyL', ctrlKey: true, shiftKey: true}).fired).toEqual(['Ctrl+Shift+KeyL']);

    appleEnv.isApple = true;
    expect(press(SEARCH, {key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true})).toEqual({fired: [], prevented: false});
    expect(press(['Alt+KeyL'], {key: '¬', code: 'KeyL', altKey: true, metaKey: true}).fired).toEqual([]);
  });

  test('a digit typed with Shift, as on a French keyboard, matches', () => {
    expect(press(['mod+0', 'meta+0'], {key: '0', code: 'Digit0', ctrlKey: true, shiftKey: true}).fired).toEqual(['mod+0']);
  });

  test('without the modifier nothing matches', () => {
    expect(press(SEARCH, {key: 'а', code: 'KeyF'})).toEqual({fired: [], prevented: false});
  });
});
