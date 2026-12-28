// @vitest-environment ./src/tests/domEnv.ts
import {expect, it} from 'vitest';
import {keepsKeyFromComposer, shouldPreserveKeyboardFocus} from '@helpers/dom/isKeyboardControl';

function keyOn(target: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', {key});
  Object.defineProperty(event, 'target', {value: target});
  return event;
}

it('reserves native scrolling keys for a focused reading region', () => {
  const region = document.createElement('div');
  region.className = 'scrollable';
  region.tabIndex = 0;
  for(const key of ['ArrowUp', 'PageDown', 'Home', ' ']) {
    expect(shouldPreserveKeyboardFocus(keyOn(region, key))).toBe(true);
  }
});

it('does not mistake the scrollable message editor for a reading region', () => {
  const editor = document.createElement('div');
  editor.className = 'input-message-input scrollable';
  editor.tabIndex = 0;
  Object.defineProperty(editor, 'isContentEditable', {value: true});
  expect(shouldPreserveKeyboardFocus(keyOn(editor, 'ArrowUp'))).toBe(false);
  expect(shouldPreserveKeyboardFocus(keyOn(editor, 'Tab'))).toBe(true);
});

it('continues to leave native control activation to the focused button', () => {
  const button = document.createElement('button');
  expect(shouldPreserveKeyboardFocus(keyOn(button, ' '))).toBe(true);
  expect(shouldPreserveKeyboardFocus(keyOn(button, 'Enter'))).toBe(true);
});

it('treats a stand-in link the way it treats a native one', () => {
  const link = document.createElement('div');
  link.setAttribute('role', 'link');
  expect(shouldPreserveKeyboardFocus(keyOn(link, 'Enter'))).toBe(true);
  expect(shouldPreserveKeyboardFocus(keyOn(link, 'a'))).toBe(true);
});

it('leaves a modifier pressed alone on the page, but lets Shift bring the composer into focus', () => {
  for(const key of ['Control', 'Meta', 'Alt', 'CapsLock']) {
    expect(keepsKeyFromComposer(new KeyboardEvent('keydown', {key}))).toBe(true);
  }

  expect(keepsKeyFromComposer(new KeyboardEvent('keydown', {key: 'Shift', shiftKey: true}))).toBe(false);
  expect(keepsKeyFromComposer(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true}))).toBe(false);
});

it('leaves copying to the page on any layout', () => {
  const press = (key: string, code: string) => keepsKeyFromComposer(new KeyboardEvent('keydown', {key, code, ctrlKey: true}));
  expect(press('c', 'KeyC')).toBe(true);
  expect(press('с', 'KeyC')).toBe(true); // * Cyrillic
  expect(press('c', 'KeyI')).toBe(true); // * Dvorak
  expect(press('j', 'KeyC')).toBe(false);
});
