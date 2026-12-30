// @vitest-environment ./src/tests/domEnv.ts
import {i18n, type LangPackKey} from '@lib/langPack';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

const JOINED = 'Test.Joined' as LangPackKey;
const LINKED = 'Test.Linked' as LangPackKey;

const apply = (langCode: string, joined: string, linked: string) => applyCachedLangPack(langCode, {
  [JOINED]: joined,
  [LINKED]: linked
});

function fragment(...nodes: (Node | string)[]) {
  const fragment = document.createDocumentFragment();
  fragment.append(...nodes);
  return fragment;
}

afterEach(() => {
  document.body.replaceChildren();
});

test('a name with an emoji stays in its phrase after every change of the language', async() => {
  await apply('en', '%s joined', '[Open](%s) now');
  const emoji = document.createElement('img');
  const element = i18n(JOINED, [fragment('Ann ', emoji)]);
  document.body.append(element);
  expect(element.textContent).toBe('Ann  joined');

  await apply('de', 'Neu: %s', '[Öffnen](%s) jetzt');
  expect(element.textContent).toBe('Neu: Ann ');
  expect(element.contains(emoji)).toBe(true);

  await apply('en', '%s joined', '[Open](%s) now');
  expect(element.textContent).toBe('Ann  joined');
  expect(element.contains(emoji)).toBe(true);
});

test('a link given in a fragment stays a link after a change of the language', async() => {
  await apply('en', '%s joined', '[Open](%s) now');
  const anchor = document.createElement('a');
  const element = i18n(LINKED, [fragment(anchor)]);
  document.body.append(element);

  await apply('de', 'Neu: %s', '[Öffnen](%s) jetzt');
  expect(element.textContent).toBe('Öffnen jetzt');
  expect(anchor.textContent).toBe('Öffnen');
  expect(element.contains(anchor)).toBe(true);
});
