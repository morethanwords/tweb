import '@helpers/peerIdPolyfill';
import {getNewsLinkTarget, isNewsLinkTarget} from '@components/news/linkTarget';

// A link of a News post that the app opens as a chat names that chat, which then opens from News as a card's channel
// does; the next chat opened anywhere else does not.

vi.mock('@lib/apiManagerProxy', () => ({default: {
  getPeer: (peerId: PeerId) => peerId === (7 as ChatId).toPeerId(true) ? {_: 'channel', id: 7, username: 'Durov', pFlags: {}} : undefined
}}));

const anchor = (href: string, onclick?: string) => {
  const element = document.createElement('a');
  element.href = href;
  if(onclick) element.setAttribute('onclick', onclick);
  return element;
};

describe('a link of a News post', () => {
  test('names the chat it opens: by its username, or a private one\'s id; none for a link opened otherwise', () => {
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/12', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://t.me/s/Durov', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://durov.t.me/123', 'im(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('https://t.me/c/1234/5', 'im(this)'))).toEqual({chatId: 1234});
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=Durov&post=12', 'tg_resolve(this)'))).toEqual({username: 'durov'});
    expect(getNewsLinkTarget(anchor('tg://privatepost?channel=1234&post=5', 'tg_privatepost(this)'))).toEqual({chatId: 1234});
    const mentionName = anchor('#100');
    mentionName.dataset.follow = '100';
    expect(getNewsLinkTarget(mentionName)).toEqual({peerId: 100});
    // * a link preview's box: its handler in its dataset, a masked one's the alert's
    const preview = anchor('https://t.me/Durov/12');
    preview.dataset.callback = 'im';
    expect(getNewsLinkTarget(preview)).toEqual({username: 'durov'});
    preview.dataset.callback = 'showMaskedAlert';
    expect(getNewsLinkTarget(preview)).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/+abc', 'joinchat(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://example.com/'))).toBeUndefined();
    // * what it opens is no chat: a story, a story album, a call, a mini app
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/s/12', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/Durov/a/3', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/somebot/myapp', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('https://t.me/Durov?voicechat', 'im(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=Durov&story=12', 'tg_resolve(this)'))).toBeUndefined();
    expect(getNewsLinkTarget(anchor('tg://resolve?domain=bot&startapp=x', 'tg_resolve(this)'))).toBeUndefined();
  });

  test('is that chat only', () => {
    expect(isNewsLinkTarget((7 as ChatId).toPeerId(true), {username: 'durov'})).toBe(true);
    expect(isNewsLinkTarget((8 as ChatId).toPeerId(true), {username: 'durov'})).toBe(false);
    expect(isNewsLinkTarget((1234 as ChatId).toPeerId(true), {chatId: 1234 as ChatId})).toBe(true);
    expect(isNewsLinkTarget(100 as PeerId, {peerId: 100 as PeerId})).toBe(true);
    expect(isNewsLinkTarget(101 as PeerId, {peerId: 100 as PeerId})).toBe(false);
  });
});
