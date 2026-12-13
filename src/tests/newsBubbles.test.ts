import {cutNewsText, NewsBubbles} from '@components/news/bubbleHost';
import type ListenerSetter from '@helpers/listenerSetter';
import '@helpers/peerIdPolyfill';

// An expanded post's bubbles are drawn ahead for its card, which takes the one drawn; one a card had to draw there and
// then is not drawn ahead again; another account's host takes the clicks over, and what the old one drew goes with it.

const fakeHost = () => {
  const clicked = vi.fn();
  return {
    clicked,
    render: vi.fn(async() => ({element: document.createElement('div'), promises: [] as Promise<any>[], destroy: vi.fn()})),
    attachClicks: vi.fn((element: HTMLElement, listenerSetter: ListenerSetter) => listenerSetter.add(element)('click', clicked)),
    destroy: vi.fn()
  };
};

const post = {key: 'p', message: {mid: 1, peerId: -1} as any, parts: [] as any[]} as any;
const text = {message: 'text', entities: [] as any[]};

describe('News bubbles', () => {
  test('a card takes the bubble drawn ahead for it, as it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const taken = bubbles.take(post, text, 'whole');
    expect(taken).not.toBeInstanceOf(Promise);
    expect(host.render).toHaveBeenCalledTimes(1);
  });

  test('one a card drew there and then is not drawn ahead again while it has it; once it is gone, it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    const taken = await bubbles.take(post, text, 'whole');
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(1);
    taken.destroy();
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(2);
  });

  test('another account\'s host takes the clicks over; what the old one drew goes', async() => {
    const old = fakeHost(), next = fakeHost();
    const bubbles = new NewsBubbles(old as any);
    const list = document.createElement('div');
    bubbles.attachClicks(list);
    list.click();
    expect(old.clicked).toHaveBeenCalledTimes(1);
    await bubbles.prepare(post, text, 'whole');
    const drawn = await old.render.mock.results[0].value;
    bubbles.setHost(next as any);
    await Promise.resolve();
    expect(old.destroy).toHaveBeenCalled();
    expect(drawn.destroy).toHaveBeenCalled();
    expect(bubbles.isHost(next as any)).toBe(true);
    // * the old host takes no click any more, the new one does
    list.click();
    expect(old.clicked).toHaveBeenCalledTimes(1);
    expect(next.clicked).toHaveBeenCalledTimes(1);
  });

  test('one a card took drawn ahead is not drawn ahead again while it has it; once it is gone, it is', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const taken = bubbles.take(post, text, 'whole') as any;
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(1);
    taken.destroy();
    await bubbles.prepare(post, text, 'whole');
    expect(host.render).toHaveBeenCalledTimes(2);
  });

  test('a post made anew lets go of what was drawn ahead for the one before', async() => {
    const host = fakeHost();
    const bubbles = new NewsBubbles(host as any);
    await bubbles.prepare(post, text, 'whole');
    const drawn = await host.render.mock.results[0].value;
    const edited = {...post, message: {...post.message}};
    expect(bubbles.take(edited, text, 'whole')).toBeInstanceOf(Promise);
    await Promise.resolve();
    expect(drawn.destroy).toHaveBeenCalled();
  });
});

// A long post's start, cut at Show more: what acts on its own text keeps acting on it, or is not a link any more.
describe('a post cut at Show more', () => {
  test('a bare link the cut runs through keeps its whole address', () => {
    const url = 'https://example.com/very/long/path';
    const message = 'a'.repeat(400) + ' ' + url + ' and more';
    expect(cutNewsText({message, entities: [{_: 'messageEntityUrl', offset: 401, length: url.length}]})).toEqual({
      message: 'a'.repeat(400) + ' https://example.com…',
      entities: [{_: 'messageEntityTextUrl', offset: 401, length: 20, url}]
    });
  });

  test('a mention the cut runs through is left plain', () => {
    const message = 'a'.repeat(410) + ' @durovchannel and more';
    expect(cutNewsText({message, entities: [{_: 'messageEntityMention', offset: 411, length: 13}]})).toEqual({
      message: 'a'.repeat(410) + ' @durovcha…',
      entities: []
    });
  });

  test('a link ending at the cut takes no "…"; what is drawn over it does', () => {
    const message = 'a'.repeat(399) + ' https://t.me/abcdefg and more';
    const bold = {_: 'messageEntityBold', offset: 0, length: 420} as const;
    const link = {_: 'messageEntityUrl', offset: 400, length: 20} as const;
    expect(cutNewsText({message, entities: [bold, link]}).entities).toEqual([{...bold, length: 421}, link]);
  });
});
