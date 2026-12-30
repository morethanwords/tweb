// @vitest-environment ./src/tests/domEnv.ts
import type {Message, MessageEntity} from '@layer';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// wrapRichText's graph starts the app's workers on import, messageForReply's builds the sidebars
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarLeft', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarRight', () => import('@/tests/mocks/stubModule'));

const BEGINNING = 'We went out early and walked along the river for a long time, then the rain began, ';

async function excerpt(message: string, highlightWord?: string, entities: MessageEntity[] = []) {
  stubBrowserGlobals();
  const {default: wrapMessageForReply} = await import('@components/wrappers/messageForReply');
  const fragment = await wrapMessageForReply({
    message: {
      _: 'message', pFlags: {}, id: 1, mid: 1, date: 1, message, totalEntities: entities, peer_id: {_: 'peerUser', user_id: 5}, peerId: 5 as PeerId, fromId: 5 as PeerId
    } as Message.message,
    highlightWord,
    managers: {} as any
  });
  const div = document.createElement('div');
  div.append(fragment);
  return div;
}

// the first import of messageForReply's graph is most of this test
describe('the text of a message found by a word', {timeout: 60_000}, () => {
  it('starts a little before a word that is far in it', async() => {
    const {textContent} = await excerpt(BEGINNING + 'and nobody had an umbrella with them', 'umbrella');
    expect(textContent).toBe('… nobody had an umbrella with them');
  });

  it('starts before the first of several words', async() => {
    const {textContent} = await excerpt(BEGINNING + 'and nobody had an umbrella with them', 'them umbrella');
    expect(textContent).toBe('… nobody had an umbrella with them');
  });

  it('is whole when the word is near its beginning', async() => {
    expect((await excerpt('Take an umbrella with you', 'umbrella')).textContent).toBe('Take an umbrella with you');
  });

  it('is cut at its end alone when nothing is looked for', async() => {
    expect((await excerpt(BEGINNING + 'and nobody had an umbrella with them')).textContent).toMatch(/^We went out early/);
  });

  it('keeps a spoiler over its own words', async() => {
    const text = BEGINNING + 'and nobody had an umbrella with them';
    const div = await excerpt(text, 'umbrella', [{_: 'messageEntitySpoiler', offset: text.indexOf('with'), length: 4}]);
    expect(div.textContent).not.toContain('with');
    expect(div.textContent).toContain('umbrella');
    expect(div.textContent).toContain('them');
  });
});
