// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import AppChatInvitesManager from '@appManagers/appChatInvitesManager';
import {Chat, ExportedChatInvite, MessagesExportedChatInvites} from '@layer';
import type {ChatInvite} from '@components/sidebarRight/tabs/chatInviteLinkShared';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import lang from '@/lang';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  tab: undefined as any,
  contextMenu: undefined as any
}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {
    tabs: {},
    appDialogsManager: {
      createChatList: () => document.createElement('ul'),
      addDialogNew: ({peerId, container}: {peerId: PeerId, container: HTMLElement}) => {
        const listEl = document.createElement('a');
        listEl.classList.add('chatlist-chat');
        listEl.dataset.peerId = '' + peerId;
        container.append(listEl);
        return {
          dom: {listEl, titleSpan: document.createElement('span'), lastMessageSpan: document.createElement('span')},
          toggleDisability: () => () => {},
          remove: () => listEl.remove()
        };
      }
    }
  }
}));
vi.mock('@lib/lottie/lottieLoader', () => ({
  default: {loadAnimationFromURLManually: vi.fn(), waitForFirstFrame: async() => {}}
}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, myId: 0, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: vi.fn()}}));
vi.mock('@lib/langPack', async() => ({
  i18n: (await import('@/tests/helpers/domMocks')).textSpan,
  joinElementsWith: (elements: Node[]) => elements
}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: (text: string) => text}));
vi.mock('@lib/richTextProcessor/wrapPlainText', () => ({default: (text: string) => text}));
vi.mock('@helpers/dom/createContextMenu', () => ({
  default: (options: any) => {
    mocks.contextMenu = options;
  }
}));
vi.mock('@helpers/date', async(importOriginal) => ({
  ...await importOriginal<object>(),
  formatFullSentTime: () => document.createElement('span')
}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public section = {};
    public scrollable = {
      container: document.createElement('div'),
      onScrollOffset: 300,
      attachBorderListeners: () => {},
      prepend: (...nodes: Node[]) => this.scrollable.container.prepend(...nodes)
    };

    constructor({appendTo, onFirstRender}: {appendTo: HTMLElement, onFirstRender: () => void}) {
      appendTo.append(this.scrollable.container);
      onFirstRender();
    }
  }
}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toastError', () => ({default: vi.fn()}));
vi.mock('@components/button', () => ({default: () => document.createElement('button')}));
vi.mock('@components/stars/starsAmount', () => ({StarsAmount: () => document.createElement('span')}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/wrappers/wrapDuration', () => ({wrapLeftDuration: () => document.createElement('span')}));
vi.mock('@components/sidebarLeft/tabs/inviteLink', () => ({
  InviteLink: class {
    public container = document.createElement('div');
    public buttonText = document.createElement('span');
    public url: string;
    public onButtonClick: () => void;
    constructor(public options: any) {}
    public setUrl(url: string) {
      this.url = url;
      this.container.dataset.url = url;
    }
  }
}));
vi.mock('@components/usernameRow', () => ({
  default: (props: any) => {
    const row = document.createElement('div');
    row.classList.add('is-link');
    const media = document.createElement('div'), title = document.createElement('div'), subtitle = document.createElement('div');
    title.classList.add('link-title');
    title.append(props.title);
    props.mediaRef?.(media);
    props.titleRef?.(title);
    props.subtitleRef?.(subtitle);
    row.append(media, title, subtitle);
    return row;
  }
}));

const CHAT_ID = 100 as ChatId;
const PAGE = 50;

const invite = (n: number, revoked?: boolean): ChatInvite => ({
  _: 'chatInviteExported',
  pFlags: revoked ? {revoked: true} : {},
  link: 'https://t.me/+' + n,
  admin_id: 1,
  date: 100000 - n
});
const range = (from: number, to: number, revoked?: boolean) => {
  const invites: ChatInvite[] = [];
  for(let n = from; n <= to; ++n) {
    invites.push(invite(n, revoked));
  }

  return invites;
};
const links = (invites: ChatInvite[]) => invites.map((invite) => invite.link);
const page = (invites: ExportedChatInvite[], count = invites.length): MessagesExportedChatInvites => ({
  _: 'messages.exportedChatInvites',
  count,
  invites,
  users: []
});

const pagesOnDemand = () => {
  const answers: ((page: MessagesExportedChatInvites) => void)[] = [];
  const getExportedChatInvites = vi.fn((_options: object) => new Promise<MessagesExportedChatInvites>((resolve) => answers.push(resolve)));
  return {getExportedChatInvites, answer: (result: MessagesExportedChatInvites) => answers.shift()!(result)};
};

describe('appChatInvitesManager.getExportedChatInvites', () => {
  const makeManager = () => {
    const manager = new AppChatInvitesManager() as any;
    const invokeApi = vi.fn(async(_method: string, _params: object) => page([]));
    Object.assign(manager, {
      apiManager: {invokeApi},
      appChatsManager: {getInputPeer: () => ({_: 'inputPeerChannel', channel_id: CHAT_ID, access_hash: '1'})},
      appUsersManager: {getUserInput: (userId: UserId) => ({_: 'inputUser', user_id: userId, access_hash: '1'}), saveApiUsers: vi.fn()}
    });
    return {manager: manager as AppChatInvitesManager, invokeApi};
  };

  test('the first page goes without an offset, as before', async() => {
    const {manager, invokeApi} = makeManager();
    await manager.getExportedChatInvites({chatId: CHAT_ID, revoked: true});
    const params = invokeApi.mock.calls[0][1] as any;
    expect(params).toMatchObject({admin_id: {_: 'inputUserSelf'}, limit: 50, revoked: true});
    expect(params.offset_date).toBeUndefined();
    expect(params.offset_link).toBeUndefined();
  });

  test('a next page goes on from the date and the link given, both of them', async() => {
    const {manager, invokeApi} = makeManager();
    await manager.getExportedChatInvites({chatId: CHAT_ID, adminId: 5 as UserId, limit: 20, offsetDate: 123, offsetLink: 'https://t.me/+1'});
    expect(invokeApi).toHaveBeenCalledWith('messages.getExportedChatInvites', expect.objectContaining({
      admin_id: {_: 'inputUser', user_id: 5, access_hash: '1'},
      limit: 20,
      offset_date: 123,
      offset_link: 'https://t.me/+1'
    }));
  });
});

describe('getChatInvitesLoader', () => {
  const makeLoader = async() => {
    const {getChatInvitesLoader} = await import('@components/sidebarRight/tabs/chatInviteLinkShared');
    const {getExportedChatInvites, answer} = pagesOnDemand();
    const loader = getChatInvitesLoader({
      chatId: CHAT_ID,
      managers: {appChatInvitesManager: {getExportedChatInvites}} as any
    });
    return {loader, getExportedChatInvites, answer};
  };

  test('asks for each page of a list from the last link of the one before, to a short page', async() => {
    const {loader, getExportedChatInvites, answer} = await makeLoader();
    loader.takePage(false, page(range(1, PAGE), 120));
    loader.takePage(true, page(range(1001, 1000 + PAGE, true), 70));
    expect(loader.isEnd(false)).toBe(false);
    expect(loader.isEnd(true)).toBe(false);

    let promise = loader.loadMore(false);
    expect(getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      revoked: false,
      limit: PAGE,
      offsetDate: invite(PAGE).date,
      offsetLink: invite(PAGE).link
    }));
    answer(page(range(PAGE + 1, PAGE * 2), 120));
    expect(links((await promise)!)).toEqual(links(range(PAGE + 1, PAGE * 2)));

    promise = loader.loadMore(false);
    expect(getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      revoked: false,
      offsetLink: invite(PAGE * 2).link
    }));
    answer(page(range(PAGE * 2 + 1, 120), 120));
    expect(links((await promise)!)).toEqual(links(range(PAGE * 2 + 1, 120)));
    expect(loader.isEnd(false)).toBe(true);
    expect(await loader.loadMore(false)).toBeUndefined();

    promise = loader.loadMore(true);
    expect(getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      revoked: true,
      offsetDate: invite(1000 + PAGE).date,
      offsetLink: invite(1000 + PAGE).link
    }));
    answer(page(range(1000 + PAGE + 1, 1070, true), 70));
    expect(await promise).toEqual(range(1000 + PAGE + 1, 1070, true));
    expect(loader.isEnd(true)).toBe(true);
    expect(getExportedChatInvites).toHaveBeenCalledTimes(3);
  });

  test('a link already shown - the main one, one created or revoked meanwhile - is not given again', async() => {
    const {loader, answer} = await makeLoader();
    loader.remember(invite(0).link);
    expect(links(loader.takePage(false, page([invite(0), ...range(1, PAGE - 1)])))).toEqual(links(range(1, PAGE - 1)));
    loader.takePage(true, page(range(1001, 1000 + PAGE, true)));

    loader.remember(invite(-1).link);
    loader.remember(invite(3).link);

    const active = loader.loadMore(false), revoked = loader.loadMore(true);
    answer(page([invite(-1), invite(0), invite(PAGE), invite(PAGE + 1)]));
    answer(page([invite(3, true), invite(1000 + PAGE + 1, true)]));
    expect(links((await active)!)).toEqual(links([invite(PAGE), invite(PAGE + 1)]));
    expect(links((await revoked)!)).toEqual([invite(1000 + PAGE + 1).link]);
  });

  test('a page of revoked links on its way when every revoked link is deleted is dropped, and none is asked for after', async() => {
    const {loader, getExportedChatInvites, answer} = await makeLoader();
    loader.takePage(false, page(range(1, 3)));
    loader.takePage(true, page(range(1001, 1000 + PAGE, true)));

    const promise = loader.loadMore(true);
    loader.endRevoked();
    answer(page(range(1000 + PAGE + 1, 1000 + PAGE * 2, true)));
    expect(await promise).toBeUndefined();
    expect(loader.isEnd(true)).toBe(true);
    expect(await loader.loadMore(true)).toBeUndefined();
    expect(getExportedChatInvites).toHaveBeenCalledOnce();
  });

  test('a page that does not move past the one before ends the list', async() => {
    const {loader, answer} = await makeLoader();
    loader.takePage(false, page(range(1, PAGE)));

    const promise = loader.loadMore(false);
    answer(page(range(1, PAGE)));
    expect(await promise).toEqual([]);
    expect(loader.isEnd(false)).toBe(true);
  });
});

function fireObserver(observer: ManualIntersectionObserverMock, isIntersecting: boolean) {
  observer.targets.forEach((target) => observer.trigger(target, isIntersecting));
}

describe('the invite links tab', () => {
  let ChatInviteLinks: typeof import('@components/sidebarRight/tabs/chatInviteLinks')['default'];
  // * the rows' graph wants the browser APIs jsdom lacks on import
  beforeAll(async() => {
    stubBrowserGlobals();
    vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
    ChatInviteLinks = (await import('@components/sidebarRight/tabs/chatInviteLinks')).default;
  }, 60_000);

  let dispose: VoidFunction;
  let container: HTMLElement;
  let scrollable: {
    container: HTMLElement,
    append: (...nodes: Node[]) => void,
    checkForTriggers: ReturnType<typeof vi.fn>,
    onScrolledBottom: (() => void) | null | undefined,
    onScrollOffset: number
  };
  let pages: ReturnType<typeof pagesOnDemand>;

  const open = async(
    invites: MessagesExportedChatInvites,
    invitesRevoked: MessagesExportedChatInvites,
    appProfileManager?: object,
    chat: Pick<Chat.chat | Chat.channel, '_' | 'pFlags'> = {_: 'channel', pFlags: {megagroup: true}}
  ) => {
    container = document.createElement('div');
    document.body.append(container);
    scrollable = {
      container,
      append: (...nodes: Node[]) => container.append(...nodes),
      checkForTriggers: vi.fn(),
      onScrolledBottom: undefined,
      onScrollOffset: 300
    };
    pages = pagesOnDemand();
    ManualIntersectionObserverMock.reset();
    mocks.tab = {
      payload: {
        chatId: CHAT_ID,
        p: {
          animationData: Promise.resolve(async() => ({})),
          invites: Promise.resolve(invites),
          invitesRevoked: Promise.resolve(invitesRevoked),
          adminsInvites: false,
          chatFull: Promise.resolve({_: 'channelFull', exported_invite: appProfileManager ? undefined : invite(0)})
        }
      },
      managers: {
        appChatsManager: {getChat: async() => ({...chat, id: CHAT_ID})},
        appChatInvitesManager: {getExportedChatInvites: pages.getExportedChatInvites},
        appProfileManager
      },
      container: document.createElement('div'),
      scrollable,
      middlewareHelper: getMiddleware(),
      listenerSetter: new ListenerSetter()
    };
    dispose = render(() => <ChatInviteLinks />, document.createElement('div'));
    await mocks.collected;
  };

  const getSection = (name: string) => [...container.querySelectorAll<HTMLElement>('.sidebar-left-section-container')]
  .find((element) => element.querySelector('.sidebar-left-section-name')?.textContent === name)!;
  const sectionLinks = (name: string) => [...getSection(name).querySelectorAll('.link-title')].map((title) => 'https://' + title.textContent);

  afterEach(() => {
    dispose?.();
    mocks.tab?.middlewareHelper.destroy();
    document.body.replaceChildren();
  });

  test('the active links go on as the end of their section comes near, a page at a time, and no link is drawn twice', async() => {
    await open(page([invite(0), ...range(1, PAGE - 1)], 80), page(range(1001, 1002, true)));
    expect(sectionLinks('InviteLinks.Additional')).toEqual(links(range(1, PAGE - 1)));
    expect(sectionLinks('RevokedLinks')).toEqual(links([invite(1001), invite(1002)]));
    expect(scrollable.onScrolledBottom).toBeUndefined();

    const [observer] = ManualIntersectionObserverMock.instances;
    expect(observer.options).toMatchObject({root: container, rootMargin: '0px 0px 300px'});
    const [end] = observer.targets;
    expect(getSection('InviteLinks.Additional').contains(end)).toBe(true);
    expect(pages.getExportedChatInvites).not.toHaveBeenCalled();

    fireObserver(observer, false);
    expect(pages.getExportedChatInvites).not.toHaveBeenCalled();
    fireObserver(observer, true);
    fireObserver(observer, true);
    expect(pages.getExportedChatInvites).toHaveBeenCalledOnce();
    expect(pages.getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      chatId: CHAT_ID,
      revoked: false,
      offsetDate: invite(PAGE - 1).date,
      offsetLink: invite(PAGE - 1).link
    }));

    const observe = vi.spyOn(observer, 'observe');
    pages.answer(page([invite(0), invite(PAGE - 1), ...range(PAGE, PAGE * 2 - 3)], 80));
    await vi.waitFor(() => expect(sectionLinks('InviteLinks.Additional')).toEqual(links(range(1, PAGE * 2 - 3))));
    expect(observe).toHaveBeenCalledExactlyOnceWith(end);
    expect(end.previousElementSibling?.lastElementChild?.querySelector('.link-title')?.textContent).toBe('t.me/+' + (PAGE * 2 - 3));

    fireObserver(observer, true);
    expect(pages.getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      revoked: false,
      offsetLink: invite(PAGE * 2 - 3).link
    }));
    pages.answer(page(range(PAGE * 2 - 2, 100), 80));
    await vi.waitFor(() => expect(observer.targets.size).toBe(0));
    expect(end.isConnected).toBe(false);
    expect(sectionLinks('InviteLinks.Additional')).toEqual(links(range(1, 100)));
    expect(sectionLinks('RevokedLinks')).toEqual(links([invite(1001), invite(1002)]));
    expect(pages.getExportedChatInvites).toHaveBeenCalledTimes(2);
  });

  test('the revoked links go on as the end of the tab comes near', async() => {
    await open(page([invite(0), ...range(1, 3)]), page(range(1001, 1000 + PAGE, true), 60));
    expect(ManualIntersectionObserverMock.instances).toEqual([]);

    scrollable.onScrolledBottom!();
    scrollable.onScrolledBottom!();
    expect(pages.getExportedChatInvites).toHaveBeenCalledOnce();
    expect(pages.getExportedChatInvites).toHaveBeenLastCalledWith(expect.objectContaining({
      revoked: true,
      offsetDate: invite(1000 + PAGE).date,
      offsetLink: invite(1000 + PAGE).link
    }));
    pages.answer(page(range(1000 + PAGE + 1, 1060, true), 60));
    await vi.waitFor(() => expect(scrollable.onScrolledBottom).toBeNull());
    expect(sectionLinks('RevokedLinks')).toEqual(links(range(1001, 1060)));
    expect(sectionLinks('InviteLinks.Additional')).toEqual(links(range(1, 3)));
  });

  const mainLink = () => container.querySelector<HTMLElement>('[data-url]')?.dataset.url;

  test.each([
    [{_: 'chat', pFlags: {}}, 'group'],
    [{_: 'channel', pFlags: {megagroup: true}}, 'group'],
    [{_: 'channel', pFlags: {broadcast: true}}, 'channel']
  ] as const)('the primary link caption names the right chat for %o', async(chat, kind) => {
    await open(page([invite(0)]), page([]), undefined, chat);
    const key = container.querySelector('.caption')!.textContent as keyof typeof lang;
    expect(lang[key]).toContain(`join your ${kind}`);
  });

  test('a chat that comes without its main link shows the one it is asked for, once', async() => {
    const permanent: ChatInvite = {...invite(9), pFlags: {permanent: true}};
    const getChatInviteLink = vi.fn(async() => permanent.link);
    await open(page([invite(1), permanent]), page([]), {
      getChatInviteLink,
      getChatFull: async() => ({_: 'channelFull', exported_invite: permanent})
    });
    expect(getChatInviteLink).toHaveBeenCalledExactlyOnceWith(CHAT_ID);
    expect(mainLink()).toBe(permanent.link);
    expect(sectionLinks('InviteLinks.Additional')).toEqual(links([invite(1)]));
  });

  test('the tab still opens when the main link cannot be made', async() => {
    const getChatInviteLink = vi.fn().mockRejectedValue({type: 'CHAT_ADMIN_REQUIRED'});
    await open(page([invite(1)]), page([]), {getChatInviteLink, getChatFull: vi.fn()});
    expect(sectionLinks('InviteLinks.Additional')).toEqual(links([invite(1)]));
  });

  test('a second press while the screen of a link is there opens no other one', async() => {
    await open(page([invite(0), ...range(1, 3)]), page([]));
    let close: VoidFunction;
    const createTab = vi.fn(() => ({
      eventListener: {addEventListener: (_name: string, callback: VoidFunction) => close = callback},
      open: vi.fn(async() => {})
    }));
    mocks.tab.slider = {createTab};
    const rows = getSection('InviteLinks.Additional').querySelectorAll<HTMLElement>('.is-link');
    const opened = () => createTab.mock.results.map(({value}) => value.open.mock.calls[0][0].chatInvite.link);

    simulateClickEvent(rows[0]);
    simulateClickEvent(rows[0]);
    simulateClickEvent(rows[1]);
    expect(opened()).toEqual(links([invite(1)]));

    close!();
    simulateClickEvent(rows[1]);
    expect(opened()).toEqual(links([invite(1), invite(2)]));
  });

  test('lists that fit their first pages ask for nothing more', async() => {
    await open(page([invite(0), ...range(1, 3)]), page(range(1001, 1002, true)));
    expect(scrollable.onScrolledBottom).toBeUndefined();
    expect(ManualIntersectionObserverMock.instances).toEqual([]);
  });
});

describe('the requests to join by one link', () => {
  let ChatInviteLinkTab: typeof import('@components/sidebarRight/tabs/chatInviteLink')['default'];
  beforeAll(async() => {
    stubBrowserGlobals();
    vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
    ChatInviteLinkTab = (await import('@components/sidebarRight/tabs/chatInviteLink')).default;
  }, 60_000);

  let dispose: VoidFunction;
  let container: HTMLElement;
  let getChatInviteImporters: ReturnType<typeof vi.fn>;

  const userIds = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => from + i);
  const importer = (userId: number) => ({_: 'chatInviteImporter', pFlags: {requested: true}, user_id: userId, date: 100000 - userId});

  // * the server gives those still waiting, after the one named as the offset
  const open = async(requested: number, usage?: number) => {
    ManualIntersectionObserverMock.reset();
    let waiting = userIds(1, requested);
    getChatInviteImporters = vi.fn().mockImplementation(async({offsetUserId = 0, limit}: {offsetUserId?: number, limit: number}) => ({
      count: waiting.length,
      importers: waiting.filter((userId) => userId > offsetUserId).slice(0, limit).map(importer)
    }));
    container = document.createElement('div');
    document.body.append(container);
    mocks.tab = {
      payload: {chatId: CHAT_ID, chatInvite: {...invite(1), requested, usage}, menuButtons: [], actions: {}},
      managers: {
        appChatsManager: {
          isBroadcast: async() => false,
          hideChatJoinRequest: async(_chatId: ChatId, peerId: PeerId) => {
            waiting = waiting.filter((userId) => userId !== +peerId);
          }
        },
        appChatInvitesManager: {getChatInviteImporters}
      },
      container: document.createElement('div'),
      content: container,
      scrollable: {container, append: (...nodes: Node[]) => container.append(...nodes), onScrollOffset: 300},
      middlewareHelper: getMiddleware(),
      listenerSetter: new ListenerSetter()
    };
    dispose = render(() => <ChatInviteLinkTab />, document.createElement('div'));
    await mocks.collected;
  };

  const rows = () => [...mocks.contextMenu.listenTo.children] as HTMLElement[];
  const shown = () => rows().map((row) => +row.dataset.peerId!);
  const accept = async(row: HTMLElement) => {
    mocks.contextMenu.findElement({target: row});
    await mocks.contextMenu.buttons[0].onClick();
  };

  afterEach(() => {
    dispose?.();
    mocks.tab?.middlewareHelper.destroy();
    document.body.replaceChildren();
  });

  test('those past the first page come as the end of the list nears, a page at a time', async() => {
    await open(PAGE * 2 + 20);
    expect(shown()).toEqual(userIds(1, PAGE));
    const [observer] = ManualIntersectionObserverMock.instances;
    expect(observer.options).toMatchObject({root: container, rootMargin: '0px 0px 300px'});
    const [end] = observer.targets;
    expect(end.previousElementSibling).toBe(mocks.contextMenu.listenTo);
    expect(getChatInviteImporters).toHaveBeenCalledOnce();

    fireObserver(observer, true);
    fireObserver(observer, true);
    await vi.waitFor(() => expect(shown()).toEqual(userIds(1, PAGE * 2)));
    expect(getChatInviteImporters).toHaveBeenCalledTimes(2);
    expect(getChatInviteImporters).toHaveBeenLastCalledWith(expect.objectContaining({
      link: invite(1).link,
      requested: true,
      offsetDate: importer(PAGE).date,
      offsetUserId: PAGE
    }));

    await vi.waitFor(() => {
      fireObserver(observer, true);
      expect(shown()).toEqual(userIds(1, PAGE * 2 + 20));
    });
    await vi.waitFor(() => expect(observer.targets.size).toBe(0));
    expect(end.isConnected).toBe(false);
    expect(getChatInviteImporters).toHaveBeenCalledTimes(3);
  });

  test('those past the first page are still found once everyone in it is answered', async() => {
    await open(PAGE + 20);
    for(const row of rows()) {
      await accept(row);
    }

    fireObserver(ManualIntersectionObserverMock.instances[0], true);
    await vi.waitFor(() => expect(shown()).toEqual(userIds(PAGE + 1, PAGE + 20)));
    expect(getChatInviteImporters).toHaveBeenCalledTimes(2);
  });

  test('with people who have joined below, the end nears in the scroll the two lists share', async() => {
    await open(PAGE + 20, 3);
    const [observer] = ManualIntersectionObserverMock.instances;
    const {root} = observer.options!;
    expect(root).not.toBe(container);
    expect(root!.contains(mocks.contextMenu.listenTo)).toBe(true);
  });

  test('a page that holds them all asks for no other', async() => {
    await open(PAGE - 1);
    expect(shown()).toEqual(userIds(1, PAGE - 1));
    expect(ManualIntersectionObserverMock.instances).toEqual([]);
  });
});
