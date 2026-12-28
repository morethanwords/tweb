// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Message, MessageMedia} from '@layer';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarLeft', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarRight', () => import('@/tests/mocks/stubModule'));
const wrapPhoto = vi.hoisted(() => vi.fn(async() => ({})));
vi.mock('@components/wrappers/photo', () => ({default: wrapPhoto}));

const message = (overrides: object): Message.message => ({
  _: 'message', pFlags: {}, id: 1, mid: 1, date: 1, message: '',
  peer_id: {_: 'peerUser', user_id: 1}, peerId: 1, fromId: 1, ...overrides
}) as any;

// the first import of messageForReply's graph is most of this test: ~20 s on a cold cache
describe('a message told in plain text', {timeout: 60_000}, () => {
  async function wrapPlain(media: MessageMedia, text = '') {
    stubBrowserGlobals();
    const {default: wrapMessageForReply} = await import('@components/wrappers/messageForReply');
    return wrapMessageForReply({message: message({media, message: text}), managers: {} as any, plain: true});
  }

  it('keeps a spoiler in the title of a checklist closed', async() => {
    const text = await wrapPlain({
      _: 'messageMediaToDo', pFlags: {},
      todo: {
        _: 'todoList', pFlags: {}, list: [],
        title: {_: 'textWithEntities', text: 'Buy a ring', entities: [{_: 'messageEntitySpoiler', offset: 6, length: 4}]}
      }
    } as any);
    expect(text).toContain('Buy a ');
    expect(text).not.toContain('ring');
  });

  it('is the address when it holds nothing but a link preview', async() => {
    const media = {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPage', pFlags: {}, id: '1', url: 'https://telegram.org/', display_url: 'telegram.org', hash: 0}} as any;
    expect(await wrapPlain(media)).toBe('https://telegram.org/');
    expect(await wrapPlain(media, 'See this')).toBe('See this');
  });

  it('names an audio file that has neither a title nor a file name', async() => {
    installLocalStrings();
    const audio = (attribute: object, file_name?: string) => ({
      _: 'messageMediaDocument', pFlags: {},
      document: {_: 'document', type: 'audio', file_name, attributes: [{_: 'documentAttributeAudio', pFlags: {}, ...attribute}]}
    }) as any as MessageMedia;
    expect(await wrapPlain(audio({}))).toContain('Audio file');
    expect(await wrapPlain(audio({}, 'a.mp3'))).toContain('a.mp3');
    expect(await wrapPlain(audio({title: 'Song'}))).toContain('Song');
  });

  it('does not take the caption of an album from a message withheld here', async() => {
    stubBrowserGlobals();
    const {default: wrapMessageForReply} = await import('@components/wrappers/messageForReply');
    const media = {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: '1'}};
    const wrap = (restriction_reason?: object[]) => wrapMessageForReply({
      message: message({media, grouped_id: 'album'}),
      managers: {appMessagesManager: {getGroupedText: async() => message({mid: 2, message: 'Caption', restriction_reason})}} as any,
      plain: true
    });
    expect(await wrap()).toContain('Caption');
    expect(await wrap([{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}])).not.toContain('Caption');
  });
});

describe('a reply to a message with a photo', {timeout: 60_000}, () => {
  async function reply(restriction_reason?: object[]) {
    stubBrowserGlobals();
    const {wrapReplyDivAndCaption} = await import('@components/chat/replyContainer');
    const subtitleEl = document.createElement('div');
    wrapPhoto.mockClear();
    await wrapReplyDivAndCaption({
      message: message({
        message: 'Caption', restriction_reason,
        media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', pFlags: {}, id: '1', sizes: [{_: 'photoSize', type: 'm', w: 90, h: 90, size: 1}]}}
      }),
      quote: {text: 'Quoted words'},
      subtitleEl,
      mediaEl: document.createElement('div'),
      managers: {} as any
    } as any);
    return subtitleEl.textContent;
  }

  it('shows the quote and the picture', async() => {
    expect(await reply()).toBe('Quoted words');
    expect(wrapPhoto).toHaveBeenCalledTimes(1);
  });

  it('shows only the reason when the message is withheld here', async() => {
    expect(await reply([{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}])).toBe('Not available');
    expect(wrapPhoto).not.toHaveBeenCalled();
  });
});
