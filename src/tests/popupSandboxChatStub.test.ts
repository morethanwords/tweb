import {expect, test} from 'vitest';
import {readFileSync} from 'fs';
import '@helpers/peerIdPolyfill';
import walkSources from '@/tests/helpers/walkSources';
import {chatStub} from '@components/popupSandbox/fixtures';

const CALL = /\bchat\??\.input\??\.(\w+)\??\.?\(/g;

test('the fixture chat\'s composer answers every method a popup calls on it', () => {
  const called = new Set<string>();
  for(const path of walkSources('src/components/popups')) {
    for(const [, method] of readFileSync(path, 'utf8').matchAll(CALL)) called.add(method);
  }

  // * a regex that silently stops matching would make the check below pass
  expect(called.has('holdDictationForHandOff')).toBe(true);
  const missing = [...called].filter((method) => typeof(chatStub.input[method]) !== 'function');
  expect(missing).toEqual([]);
});

test('the media popup\'s hold of the dictation is released without a word', () => {
  const release = chatStub.input.holdDictationForHandOff();
  expect(typeof(release)).toBe('function');
  expect(() => release()).not.toThrow();
});
