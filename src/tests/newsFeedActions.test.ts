// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {ChatType} from '@components/chat/chatType';
import {ChatFeedActions, FeedAwayTimer, getBubbleOpenTarget, notePlayPress, takePlayPress, watchPlayedTime} from '@components/chat/feedActions';
import getFeedMediaKind from '@components/chat/feedMediaKind';
import {getFeedLinkAction} from '@components/news/linkTarget';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {MASKED_LINK_OPENED_EVENT, isMaskedLink} from '@helpers/addAnchorListener';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {makeAnchor} from '@/tests/helpers/anchor';

const CHANNEL = (7 as ChatId).toPeerId(true);
const SOURCE = (8 as ChatId).toPeerId(true);
const GROUP = (9 as ChatId).toPeerId(true);
const CLOSED = (10 as ChatId).toPeerId(true);
const LEFT_PUBLIC = (11 as ChatId).toPeerId(true);
const FORBIDDEN = (12 as ChatId).toPeerId(true);
const IN_NEWS = (13 as ChatId).toPeerId(true);
const FRIEND = (20 as UserId).toPeerId(false);
const BOT = (21 as UserId).toPeerId(false);
const ME = (22 as UserId).toPeerId(false);

vi.mock('@lib/apiManagerProxy', () => ({default: {
  getChat: (chatId: ChatId) => ({
    7: {_: 'channel', id: 7, pFlags: {broadcast: true}},
    8: {_: 'channel', id: 8, pFlags: {broadcast: true}},
    9: {_: 'channel', id: 9, pFlags: {megagroup: true}},
    10: {_: 'channel', id: 10, pFlags: {broadcast: true, left: true}},
    11: {_: 'channel', id: 11, username: 'open', pFlags: {broadcast: true, left: true}},
    12: {_: 'channelForbidden', id: 12, pFlags: {broadcast: true}},
    13: {_: 'channel', id: 13, pFlags: {broadcast: true, left: true, in_news: true}}
  } as any)[chatId],
  getUser: (userId: UserId) => ({20: {_: 'user', id: 20, pFlags: {}}, 21: {_: 'user', id: 21, pFlags: {bot: true}}} as any)[userId],
  getPeer: (): any => undefined
}}));

vi.mock('@components/appMediaPlaybackController', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  return {default: Object.assign(new EventListenerBase<any>(), {getPlayingDetails: (): any => undefined})};
});

/** A press as a pointer makes it: the app's press event, then a click. */
const press = (element: HTMLElement, init: MouseEventInit = {}) => {
  if(CLICK_EVENT_NAME !== 'click') element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true, button: 0, ...init}));
  element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, button: 0, detail: 1, ...init}));
};

const post = (mid: number, extra: object = {}): any => ({_: 'message', peerId: CHANNEL, mid, pFlags: {}, ...extra});
const forwarded = (peerId: PeerId, mid: number, source = SOURCE, channelPost = 40): any =>
  post(mid, {peerId, fwdFromId: source, fwd_from: {channel_post: channelPost}});

/** A track of `message`: a media element of its own, as each track of a post has. */
const track = (message: any) => ({message, media: {paused: true} as HTMLMediaElement});
const play = (playing: ReturnType<typeof track>, paused = false) => {
  (playing.media as any).paused = paused;
  vi.spyOn(appMediaPlaybackController, 'getPlayingDetails').mockReturnValue({...playing, doc: {_: 'document', type: 'voice'}} as any);
  if(!paused) appMediaPlaybackController.dispatchEvent('play', appMediaPlaybackController.getPlayingDetails()!);
};

beforeEach(() => {
  vi.useFakeTimers();
  rootScope.myId = ME;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(chatOptions: {type?: ChatType, peerId?: PeerId, threadId?: number, newsVisit?: any} = {}) {
  let rid = 0;
  const reportEvent = vi.fn(async(event: any, held?: boolean) => ++rid);
  const releaseEvent = vi.fn();
  const messages = new Map<string, any>();
  const chat: any = {
    type: ChatType.Chat,
    peerId: CHANNEL,
    managers: {appNewsManager: {reportEvent, releaseEvent}},
    getMessage: (fullMid: string) => messages.get(fullMid),
    ...chatOptions
  };
  const keep = (message: any) => messages.set(makeFullMid(message), message);
  const actions = new ChatFeedActions(chat);
  const element = document.createElement('div');
  document.body.append(element);
  const listenerSetter = new ListenerSetter();
  actions.attach((type, listener, options) => listenerSetter.add(element)(type, listener as EventListener, options));
  const bubbleOf = (message: any) => {
    messages.set(makeFullMid(message), message);
    const bubble = makeMessageBubble(message.peerId, message.mid);
    element.append(bubble);
    return bubble;
  };
  const linkIn = (bubble: HTMLElement, href = 'https://example.com/') => bubble.appendChild(makeAnchor(href));
  const nameIn = (bubble: HTMLElement, peerId: PeerId) => {
    const title = document.createElement('span');
    title.className = 'peer-title';
    title.dataset.peerId = '' + peerId;
    return bubble.appendChild(title);
  };
  onTestFinished(() => {
    listenerSetter.removeAll();
    element.remove();
  });
  return {chat, actions, reportEvent, releaseEvent, bubbleOf, linkIn, nameIn, keep};
}

describe('a media of a post', () => {
  test('is of the kind the server knows, a sticker of none', () => {
    expect(getFeedMediaKind({_: 'photo'} as any)).toBe('photo');
    for(const type of ['voice', 'round', 'gif', 'video'] as const) {
      expect(getFeedMediaKind({_: 'document', type} as any)).toBe(type);
    }

    expect(getFeedMediaKind({_: 'document', type: 'audio'} as any)).toBe('document');
    expect(getFeedMediaKind({_: 'document', type: 'pdf'} as any)).toBe('document');
    expect(getFeedMediaKind({_: 'document', type: 'sticker', sticker: 1} as any)).toBeUndefined();
  });

  test('played is timed by its listening, the pauses left out, until another track plays, of the same post too', () => {
    const voice = track(post(1)), done = vi.fn();
    play(voice);
    watchPlayedTime(voice, done);
    vi.advanceTimersByTime(3000);
    play(voice, true);
    appMediaPlaybackController.dispatchEvent('pause');
    vi.advanceTimersByTime(20e3);
    play(voice);
    vi.advanceTimersByTime(2000);
    play(track(post(1)));
    expect(done).toHaveBeenCalledWith(5000);
  });

  test('played ends a minute into a pause, and untimed when it never played', () => {
    const voice = track(post(1)), done = vi.fn(), never = vi.fn();
    play(voice);
    watchPlayedTime(voice, done);
    watchPlayedTime(track(post(3)), never);
    vi.advanceTimersByTime(1000);
    play(voice, true);
    appMediaPlaybackController.dispatchEvent('pause');
    vi.advanceTimersByTime(60e3);
    expect(done).toHaveBeenCalledWith(1000);
    expect(never).toHaveBeenCalledWith(undefined);
  });

  test('is opened by the play its own last press asked for: not another track, not a later press\'s, not one going on', () => {
    const row = (message: any, audio?: HTMLMediaElement) => Object.assign(makeMessageBubble(message.peerId, message.mid), {audio});
    const first = track(post(1)), second = track(post(2)), news = {}, chat = {};
    notePlayPress(chat, row(first.message));
    expect(takePlayPress(chat, {...first, doc: undefined} as any)).toBe(true);
    expect(takePlayPress(chat, {...first, doc: undefined} as any)).toBe(false);

    notePlayPress(news, row(second.message));
    notePlayPress(chat, row(second.message));
    expect(takePlayPress(news, {...second, doc: undefined} as any)).toBe(false);
    play(first);
    notePlayPress(chat, row(first.message, first.media));
    expect(takePlayPress(chat, {...first, doc: undefined} as any)).toBe(false);

    const other = track(post(1));
    notePlayPress(chat, row(other.message, other.media));
    expect(takePlayPress(chat, {...first, doc: undefined} as any)).toBe(false);
    vi.advanceTimersByTime(31e3);
    expect(takePlayPress(chat, {...other, doc: undefined} as any)).toBe(false);
  });
});

describe('an action timed until its screen is in front again', () => {
  test('takes the time it was away; done in place, it goes untimed; the next one ends it untimed', () => {
    const timer = new FeedAwayTimer(), first = vi.fn(), second = vi.fn(), third = vi.fn();
    timer.begin(first);
    timer.setInFront(false);
    vi.advanceTimersByTime(4000);
    timer.setInFront(true);
    expect(first).toHaveBeenCalledWith(4000);

    timer.begin(second);
    vi.advanceTimersByTime(2000);
    expect(second).toHaveBeenCalledWith(undefined);

    timer.begin(third);
    timer.setInFront(true);
    timer.begin(vi.fn());
    expect(third).toHaveBeenCalledWith(undefined);
  });
});

describe('a link of a post', () => {
  test('opens Instant View, Telegram, or anything outside it; with Ctrl an Instant View link opens its page', () => {
    const ctrl = new MouseEvent('click', {ctrlKey: true});
    const preview = makeAnchor('https://example.com/a');
    preview.classList.add('webpage');
    preview.dataset.instantView = '';
    expect(getFeedLinkAction(preview)).toEqual({action: 'open_iv'});
    expect(getFeedLinkAction(preview, ctrl)).toEqual({action: 'open_link', kind: 'external'});
    // A preview's site name is handled by the preview.
    expect(getFeedLinkAction(preview.appendChild(makeAnchor('https://example.com/a')))).toEqual({action: 'open_iv'});
    expect(getFeedLinkAction(makeAnchor('https://example.com/b', 'tg_iv(this)'))).toEqual({action: 'open_iv'});
    expect(getFeedLinkAction(makeAnchor('https://example.com/b', 'tg_iv(this)'), ctrl)).toEqual({action: 'open_link', kind: 'external'});
    expect(getFeedLinkAction(makeAnchor('tel:+123'))).toEqual({action: 'open_link', kind: 'external'});
    expect(getFeedLinkAction(makeAnchor('mailto:a@b.c'))).toEqual({action: 'open_link', kind: 'external'});
    expect(getFeedLinkAction(makeAnchor('https://telegra.ph/a'))).toEqual({action: 'open_iv'});
    expect(getFeedLinkAction(makeAnchor('https://example.com/a'))).toEqual({action: 'open_link', kind: 'external'});
    expect(getFeedLinkAction(makeAnchor('https://t.me/durov/1'))).toEqual({action: 'open_link', kind: 'in_app'});
    expect(getFeedLinkAction(makeAnchor('tg://resolve?domain=durov'))).toEqual({action: 'open_link', kind: 'in_app'});
  });

  test('in a masked web page preview is asked about by the preview\'s alert', () => {
    const preview = makeAnchor('https://example.com/');
    preview.classList.add('webpage');
    preview.dataset.callback = 'showMaskedAlert';
    const siteName = preview.appendChild(makeAnchor('https://example.com/'));
    expect(isMaskedLink(siteName)).toBe(true);
    expect(isMaskedLink(makeAnchor('https://example.com/'))).toBe(false);
    // A mention in its description opens by its own handler, unasked.
    expect(isMaskedLink(preview.appendChild(makeAnchor('https://t.me/durov', 'im(this)')))).toBe(false);
  });
});

describe('a channel\'s posts', () => {
  const visit = {opened: {10: {id: 'r1', rank: 4}}, recommendationId: 'r1', rank: 3};

  test('report an open with the visit a recommendation began: its post opened, the others neighbours', async() => {
    const {actions, reportEvent, releaseEvent} = setup({newsVisit: visit});
    actions.openMedia(post(10), 'photo', 'away');
    actions.setInFront(false);
    vi.advanceTimersByTime(3000);
    actions.setInFront(true);
    await vi.runAllTimersAsync();
    expect(reportEvent).toHaveBeenCalledWith({
      peerId: CHANNEL, mid: 10, action: 'open_media', surface: 'channel', kind: 'photo',
      recommendation_id: 'r1', recommendation_rank: 4, recommendation_role: 'opened'
    }, true);
    expect(releaseEvent).toHaveBeenCalledWith(1, 3000);

    actions.openMedia(post(11), 'document', 'none');
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 11, recommendation_rank: 3, recommendation_role: 'neighbour'}));
  });

  test('report no recommendation outside a visit, and nothing of an ad, an unsent post or News', () => {
    const {actions, reportEvent} = setup();
    actions.copyLink(post(10));
    expect(reportEvent).toHaveBeenCalledWith({peerId: CHANNEL, mid: 10, action: 'forward', surface: 'channel', kind: 'copy_link'});

    reportEvent.mockClear();
    actions.openMedia(post(-1), 'photo', 'none');
    actions.openMedia(post(12, {pending: true}), 'photo', 'none');
    const news = setup({type: ChatType.News});
    news.actions.openMedia(post(10), 'photo', 'none');
    expect(reportEvent).not.toHaveBeenCalled();
    expect(news.reportEvent).not.toHaveBeenCalled();
  });

  test('report each listening by its own time: a track played after another lets the first go', async() => {
    const {actions, reportEvent, releaseEvent} = setup();
    const first = track(post(10)), second = track(post(11));
    play(first);
    actions.openMedia(first.message, 'voice', 'played', first);
    vi.advanceTimersByTime(7000);
    play(second);
    actions.openMedia(second.message, 'voice', 'played', second);
    vi.advanceTimersByTime(2000);
    appMediaPlaybackController.dispatchEvent('stop');
    await vi.runAllTimersAsync();
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({mid: 10, action: 'open_media', kind: 'voice'}), true);
    expect(releaseEvent).toHaveBeenCalledWith(1, 7000);
    expect(releaseEvent).toHaveBeenCalledWith(2, 2000);
  });

  test('report a link (a masked one once its alert opens it), a mention, and the header of a post forwarded from another channel', () => {
    const {reportEvent, bubbleOf, linkIn, nameIn} = setup();
    press(linkIn(bubbleOf(post(10))));
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 10, action: 'open_link', kind: 'external'}), true);

    press(nameIn(bubbleOf(post(11)), SOURCE));
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 11, action: 'open_link', kind: 'in_app'}), true);

    press(nameIn(bubbleOf(post(12, {fwdFromId: SOURCE, fwd_from: {channel_post: 40}})), SOURCE));
    expect(reportEvent).toHaveBeenLastCalledWith({peerId: SOURCE, mid: 40, action: 'open_channel', surface: 'channel', kind: undefined});

    const masked = linkIn(bubbleOf(post(15)));
    masked.dataset.callback = 'showMaskedAlert';
    reportEvent.mockClear();
    press(masked);
    expect(reportEvent).not.toHaveBeenCalled();
    masked.dispatchEvent(new CustomEvent(MASKED_LINK_OPENED_EVENT, {bubbles: true}));
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 15, action: 'open_link', kind: 'external'}), true);

    reportEvent.mockClear();
    press(nameIn(bubbleOf(post(13, {fwdFromId: CHANNEL, fwd_from: {channel_post: 2}})), CHANNEL));
    const reply = bubbleOf(post(14));
    reply.dataset.replyToPeerId = '' + CHANNEL;
    const quote = document.createElement('div');
    quote.className = 'reply';
    reply.append(quote);
    press(quote);
    expect(reportEvent).not.toHaveBeenCalled();
  });

  test('take the name in an expired story\'s row, drawn as a reply, for a name', () => {
    const {reportEvent, bubbleOf, nameIn} = setup();
    const bubble = bubbleOf(post(16));
    // the post itself answers another one
    bubble.dataset.replyToPeerId = '' + CHANNEL;
    const row = document.createElement('div');
    row.className = 'message expired-story-message';
    const reply = document.createElement('div');
    reply.className = 'reply is-expired-story';
    row.append(reply);
    bubble.append(row);
    const name = nameIn(reply, FRIEND);
    expect(getBubbleOpenTarget(name)).toBe(FRIEND);
    press(name);
    expect(reportEvent).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({mid: 16, action: 'open_link', kind: 'in_app'}), true);
  });

  test('report a link of the album part it is in, and no visit for a preview\'s picture or a link to a place on the page', () => {
    const {reportEvent, bubbleOf, linkIn} = setup();
    const album = bubbleOf(post(20));
    bubbleOf(post(21)).remove();
    const part = document.createElement('div');
    part.className = 'grouped-item';
    part.dataset.mid = '21';
    album.append(part);
    press(linkIn(part));
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 21}), true);

    reportEvent.mockClear();
    const preview = linkIn(bubbleOf(post(22)));
    const picture = document.createElement('div');
    picture.className = 'webpage-preview-resizer';
    preview.append(picture);
    press(picture);
    press(linkIn(bubbleOf(post(23)), '#'));
    press(linkIn(bubbleOf(post(24)), '#section'));
    press(linkIn(bubbleOf(post(26)), 'https://#section'));
    for(const handler of ['onBankCardClick', 'searchByHashtag']) {
      linkIn(bubbleOf(post(27)), 'https://example.com/').dataset.callback = handler;
    }
    [...document.querySelectorAll<HTMLElement>('.bubble[data-mid="27"] a')].forEach((anchor) => press(anchor));
    expect(reportEvent).not.toHaveBeenCalled();

    const mention = linkIn(bubbleOf(post(25)), '#20');
    mention.dataset.follow = '20';
    press(mention);
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({mid: 25, action: 'open_link', kind: 'in_app'}), true);
  });

  test('report a preview once, as the bubbles open it', () => {
    const {reportEvent, bubbleOf, linkIn} = setup();
    const preview = linkIn(bubbleOf(post(30)));
    preview.classList.add('webpage');
    preview.dataset.instantView = '';
    press(preview);
    expect(reportEvent).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({mid: 30, action: 'open_iv'}), true);
  });
});

describe('a channel post forwarded elsewhere', () => {
  test('reports a forwarded voice message by its own listening', async() => {
    const {actions, reportEvent, releaseEvent} = setup({peerId: GROUP});
    const voice = track(forwarded(GROUP, 5));
    play(voice);
    actions.openMedia(voice.message, 'voice', 'played', voice);
    vi.advanceTimersByTime(7000);
    appMediaPlaybackController.dispatchEvent('stop');
    await vi.runAllTimersAsync();
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({peerId: SOURCE, mid: 40, surface: 'group'}), true);
    expect(releaseEvent).toHaveBeenCalledWith(1, 7000);
  });

  test('reports under its channel and post, by the place, with no recommendation', () => {
    const places = [
      [GROUP, ChatType.Chat, 'group'],
      [FRIEND, ChatType.Chat, 'chat'],
      [BOT, ChatType.Chat, 'bot']
    ] as const;
    for(const [peerId, type, surface] of places) {
      const {actions, reportEvent} = setup({peerId, type, newsVisit: {opened: {}, recommendationId: 'r1', rank: 3}});
      actions.openMedia(forwarded(peerId, 5), 'video', 'none');
      expect(reportEvent).toHaveBeenCalledWith({peerId: SOURCE, mid: 40, action: 'open_media', surface, kind: 'video'});
    }
  });

  test('reports its header, a link and a mention in it, but no copied link of the place\'s own', () => {
    const {actions, reportEvent, bubbleOf, linkIn, nameIn} = setup({peerId: GROUP});
    const bubble = bubbleOf(forwarded(GROUP, 5));
    press(nameIn(bubble, SOURCE));
    expect(reportEvent).toHaveBeenLastCalledWith({peerId: SOURCE, mid: 40, action: 'open_channel', surface: 'group', kind: undefined});
    press(linkIn(bubble));
    expect(reportEvent).toHaveBeenLastCalledWith({peerId: SOURCE, mid: 40, action: 'open_link', surface: 'group', kind: 'external'}, true);
    press(nameIn(bubble, FRIEND));
    expect(reportEvent).toHaveBeenLastCalledWith(expect.objectContaining({action: 'open_link', kind: 'in_app'}), true);

    reportEvent.mockClear();
    actions.copyLink(forwarded(GROUP, 5));
    expect(reportEvent).not.toHaveBeenCalled();
  });

  test('reports in a group\'s own thread as the group, in a channel post\'s comments as its discussion', () => {
    const thread = setup({peerId: GROUP, type: ChatType.Discussion, threadId: 100});
    thread.keep(post(100, {peerId: GROUP}));
    thread.actions.openMedia(forwarded(GROUP, 5), 'photo', 'none');
    expect(thread.reportEvent).toHaveBeenCalledWith(expect.objectContaining({surface: 'group'}));

    const comments = setup({peerId: GROUP, type: ChatType.Discussion, threadId: 101});
    comments.keep(post(101, {peerId: GROUP, fwd_from: {channel_post: 3, saved_from_msg_id: 3}}));
    comments.actions.openMedia(forwarded(GROUP, 5), 'photo', 'none');
    expect(comments.reportEvent).toHaveBeenCalledWith(expect.objectContaining({surface: 'discussion'}));
  });

  test('reports no header of a channel that would not open, in a channel too', () => {
    const {reportEvent, bubbleOf, nameIn} = setup();
    press(nameIn(bubbleOf(post(5, {fwdFromId: CLOSED, fwd_from: {channel_post: 4}})), CLOSED));
    press(nameIn(bubbleOf(post(6, {fwdFromId: FORBIDDEN, fwd_from: {channel_post: 4}})), FORBIDDEN));
    expect(reportEvent).not.toHaveBeenCalled();
  });

  test('reports nothing in Saved Messages, of a channel that would not open, or of a message not from a channel', () => {
    const saved = setup({peerId: ME});
    saved.actions.openMedia(forwarded(ME, 5), 'photo', 'none');
    expect(saved.reportEvent).not.toHaveBeenCalled();

    const {actions, reportEvent} = setup({peerId: GROUP});
    actions.openMedia(forwarded(GROUP, 6, CLOSED), 'photo', 'none');
    actions.openMedia(forwarded(GROUP, 7, FRIEND), 'photo', 'none');
    actions.openMedia(forwarded(GROUP, 10, FORBIDDEN), 'photo', 'none');
    actions.openMedia(post(8, {peerId: GROUP}), 'photo', 'none');
    expect(reportEvent).not.toHaveBeenCalled();
    actions.openMedia(forwarded(GROUP, 9, LEFT_PUBLIC), 'photo', 'none');
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({peerId: LEFT_PUBLIC}));
    // A private channel followed in News is read there: it opens.
    actions.openMedia(forwarded(GROUP, 11, IN_NEWS), 'photo', 'none');
    expect(reportEvent).toHaveBeenCalledWith(expect.objectContaining({peerId: IN_NEWS}));
  });
});
