import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import {CLICK_EVENT_NAME, simulateClickEvent} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';

// The plate of a channel of News, as the iOS client has it: "Add to News" joins it for News alone and says "Added to
// News" at once, in a toast too; "Remove from Chats" shows the channel left at once and leaves it once its toast has
// gone without an Undo.

// * what the plate's menus and leaving would bring in is not what is looked at here
vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@components/buttonMenuToggle', () => ({default: vi.fn()}));
vi.mock('@components/news/newspaperIcon', () => ({newspaperMenuIcon: vi.fn()}));
vi.mock('@components/news/membership', () => ({isChannelInNews: vi.fn()}));
vi.mock('@components/chat/joinChat', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/toast', async(importOriginal) => ({...await importOriginal<typeof import('@components/toast')>(), toast: vi.fn(), hideToast: vi.fn()}));

import {isChannelInNews} from '@components/news/membership';
import joinChat from '@components/chat/joinChat';
import {toast} from '@components/toast';
import NewsChannelControls from '@components/news/channelControls';

const PEER_ID = (5 as ChatId).toPeerId(true);

function setup(start: {inNews: boolean, left: boolean} = {inNews: false, left: true}) {
  const state = {...start};
  vi.mocked(isChannelInNews).mockImplementation(() => state.inNews);
  vi.mocked(toast).mockReset();
  // * joined for News alone: the server keeps it left, and in News
  vi.mocked(joinChat).mockReset().mockImplementation(async({forNews}) => {
    if(forNews) state.inNews = true;
    else state.left = false;
    return 'joined';
  });
  const channel = () => ({_: 'channel', id: 5, pFlags: state.left ? {left: true} : {}} as any);
  const managers = {
    appChatsManager: {
      getChat: async() => channel(),
      editChannelNews: vi.fn(async(_: ChatId, news: boolean) => {
        state.inNews = news;
        state.left = news;
      }),
      leaveChannelFromChats: vi.fn(async() => {
        state.left = true;
        state.inNews = false;
      }),
      removeChannelFromNews: vi.fn(async() => {
        state.left = true;
        state.inNews = false;
      })
    },
    appMessagesManager: {togglePeerMute: vi.fn(async() => {})}
  } as any;

  const controls: NewsChannelControls = new NewsChannelControls({
    getPeerId: () => PEER_ID,
    managers,
    listenerSetter: new ListenerSetter(),
    makeButton: (content) => {
      const button = document.createElement('button');
      button.append(content);
      return button;
    },
    onChange: () => controls.update(channel())
  });
  controls.update(channel());

  const [add, news, chats] = controls.buttons;
  const shown = () => controls.buttons.filter((button) => !button.classList.contains('hide'));
  // * the toast's content, and what closing it does
  const lastToast = () => {
    const calls = vi.mocked(toast).mock.calls;
    return calls[calls.length - 1] as [HTMLElement, (() => void)?, number?];
  };
  return {controls, state, managers, add, news, chats, shown, lastToast};
}

describe('the plate of a channel of News', () => {
  // * jsdom has no animations; the buttons here are not in the document, so none would run
  beforeEach(() => {
    (Element.prototype as any).getAnimations = (): Animation[] => [];
  });
  afterEach(() => {
    delete (Element.prototype as any).getAnimations;
  });

  test('Add to News joins it for News alone and says Added to News at once, in a toast too', async() => {
    const {add, news, shown, lastToast} = setup();
    expect(shown()).toEqual([add]);

    simulateClickEvent(add);
    await vi.waitFor(() => expect(shown()).toEqual([news]));
    expect(joinChat).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, forNews: true}));
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    expect(lastToast()[2]).toBeUndefined();
  });

  test('Add to News says nothing while a guard bot checks the join: nothing is joined yet', async() => {
    const {add} = setup();
    vi.mocked(joinChat).mockImplementation(async() => 'verifying');
    simulateClickEvent(add);
    await vi.waitFor(() => expect(joinChat).toHaveBeenCalled());
    await pause(50);
    expect(toast).not.toHaveBeenCalled();
  });

  test('Add to Chats moves a channel of News into Chats, muted, and says so', async() => {
    const {controls, managers, chats, shown} = setup({inNews: true, left: true});
    await (controls as any).addToChats(PEER_ID);
    expect(managers.appChatsManager.editChannelNews).toHaveBeenCalledWith(5, false);
    expect(managers.appMessagesManager.togglePeerMute).toHaveBeenCalledWith({peerId: PEER_ID, mute: true});
    expect(shown()).toEqual([chats]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
  });

  test('Remove from Chats shows the channel left at once, and leaves it once its toast has gone', async() => {
    const {controls, managers, add, shown, lastToast} = setup({inNews: false, left: false});
    (controls as any).removeFromChats(PEER_ID);
    await Promise.resolve();
    expect(shown()).toEqual([add]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    const [, onClose, duration] = lastToast();
    expect(duration).toBe(5000);
    expect(managers.appChatsManager.leaveChannelFromChats).not.toHaveBeenCalled();

    onClose();
    await vi.waitFor(() => expect(managers.appChatsManager.leaveChannelFromChats).toHaveBeenCalledWith(5));
    expect(shown()).toEqual([add]);
  });

  test('Add to News pressed while the leave waits keeps the channel, in News alone: the toast closing on that press first', async() => {
    const {controls, managers, add, news, shown, lastToast} = setup({inNews: false, left: false});
    document.body.append(add);
    (controls as any).removeFromChats(PEER_ID);
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    const [, onClose] = lastToast();
    // * the toast as it is: a press anywhere closes it, and goes no further
    const closeToast = (e: Event) => {
      e.stopPropagation();
      onClose();
    };
    document.addEventListener(CLICK_EVENT_NAME, closeToast, {capture: true});
    try {
      simulateClickEvent(add);
    } finally {
      document.removeEventListener(CLICK_EVENT_NAME, closeToast, {capture: true});
      add.remove();
    }

    await vi.waitFor(() => expect(managers.appChatsManager.editChannelNews).toHaveBeenCalledWith(5, true));
    await vi.waitFor(() => expect(shown()).toEqual([news]));
    expect(managers.appChatsManager.leaveChannelFromChats).not.toHaveBeenCalled();
  });

  test('Add to News pressed while the leave is on its way joins the channel for News once the leave is made', async() => {
    const {controls, managers, add, news, shown, lastToast} = setup({inNews: false, left: false});
    let leave: () => void;
    managers.appChatsManager.leaveChannelFromChats.mockImplementationOnce(() => new Promise<void>((resolve) => leave = resolve));
    (controls as any).removeFromChats(PEER_ID);
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    lastToast()[1]();
    expect(managers.appChatsManager.leaveChannelFromChats).toHaveBeenCalledWith(5);

    simulateClickEvent(add);
    await pause(0);
    expect(joinChat).not.toHaveBeenCalled();
    leave();
    await vi.waitFor(() => expect(joinChat).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, forNews: true})));
    await vi.waitFor(() => expect(shown()).toEqual([news]));
  });

  test('Add to Chats waits for a guard bot\'s check: nothing is muted nor said while it decides', async() => {
    const {controls, managers} = setup({inNews: false, left: true});
    vi.mocked(joinChat).mockImplementation(async() => 'verifying');
    await (controls as any).addToChats(PEER_ID);
    expect(joinChat).toHaveBeenCalled();
    expect(managers.appMessagesManager.togglePeerMute).not.toHaveBeenCalled();
    await pause(0);
    expect(toast).not.toHaveBeenCalled();
  });

  test('Remove from News says so, but not where the channel was put into Chats meanwhile, on another device', async() => {
    const {controls, managers, state, add, chats, shown} = setup({inNews: true, left: true});
    await (controls as any).removeFromNews(PEER_ID);
    expect(shown()).toEqual([add]);
    await vi.waitFor(() => expect(toast).toHaveBeenCalledTimes(1));

    vi.mocked(toast).mockClear();
    Object.assign(state, {inNews: true, left: true});
    managers.appChatsManager.removeChannelFromNews.mockImplementationOnce(async() => {
      Object.assign(state, {inNews: false, left: false});
    });
    await (controls as any).removeFromNews(PEER_ID);
    expect(shown()).toEqual([chats]);
    await pause(0);
    expect(toast).not.toHaveBeenCalled();
  });

  test('Undo of Remove from Chats leaves nothing: the channel stays in Chats', async() => {
    const {controls, managers, chats, shown, lastToast} = setup({inNews: false, left: false});
    (controls as any).removeFromChats(PEER_ID);
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    const [content, onClose] = lastToast();
    content.querySelector('a').dispatchEvent(new MouseEvent('click', {bubbles: true}));
    expect(shown()).toEqual([chats]);

    // * the toast closing after the Undo makes no leave
    onClose();
    await Promise.resolve();
    expect(managers.appChatsManager.leaveChannelFromChats).not.toHaveBeenCalled();
  });
});
