// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, onTestFinished, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import '@helpers/peerIdPolyfill';
import {REPLIES_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';

const mocks = vi.hoisted(() => ({
  addDialogNew: vi.fn()
}));

vi.mock('@lib/appDialogsManager', () => ({default: {addDialogNew: mocks.addDialogNew}}));
vi.mock('@components/selectorSearch', () => ({default: class {}}));
vi.mock('@components/popups/premium', () => ({default: class {}}));
vi.mock('@lib/rootScope', () => ({default: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@lib/langPack', () => ({i18n: vi.fn((key: string) => {
  const element = document.createElement('span');
  element.textContent = key;
  return element;
})}));
vi.mock('@components/emptyPlaceholder', () => ({default: vi.fn()}));
vi.mock('@helpers/dialogsPlaceholder', () => ({default: class {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/getChatMembersString', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/getUserStatusString', () => ({default: vi.fn()}));
vi.mock('@richTextProcessor/wrapEmojiText', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: vi.fn()}));

import AppSelectPeers from '@components/appSelectPeers';
import apiManagerProxy from '@lib/apiManagerProxy';
import * as mocked1 from '@lib/appDialogsManager';
import * as mocked2 from '@components/popups/premium';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appDialogsManager: (mocked1 as any).default,
  showPremiumPopup: (mocked2 as any).default
});


describe('selector dialog readiness', () => {
  let selector: AppSelectPeers;
  let middlewareHelper: ReturnType<typeof getMiddleware>;
  let listMiddlewareHelper: ReturnType<typeof getMiddleware>;
  let titles: Map<PeerId, ReturnType<typeof deferredPromise<void>>>;
  let avatars: Map<PeerId, ReturnType<typeof deferredPromise<void>>>;

  const peerId = (id: number) => id.toPeerId();
  const render = (ids: PeerId[], append?: boolean): Promise<void> => (selector as any).renderResults(ids, append);

  beforeEach(() => {
    middlewareHelper = getMiddleware();
    listMiddlewareHelper = getMiddleware();
    titles = new Map();
    avatars = new Map();
    mocks.addDialogNew.mockImplementation((options) => {
      const container = document.createElement('a');
      container.dataset.peerId = '' + options.peerId;
      const title = document.createElement('span');
      const avatar = document.createElement('span');
      const subtitle = document.createElement('span');
      container.append(title, avatar, subtitle);
      const titleReady = deferredPromise<void>();
      const avatarReady = deferredPromise<void>();
      titles.set(options.peerId, titleReady);
      avatars.set(options.peerId, avatarReady);
      options.loadPromises?.push(
        titleReady.then(() => title.textContent = 'Title'),
        avatarReady.then(() => avatar.textContent = 'Avatar')
      );
      if(options.container) {
        options.container[options.append === false ? 'prepend' : 'append'](container);
      }
      const rowMiddlewareHelper = options.wrapOptions.middleware.create();
      const dialogElement = {
        container,
        middlewareHelper: rowMiddlewareHelper,
        dom: {containerEl: container, lastMessageSpan: subtitle},
        destroy: () => rowMiddlewareHelper.destroy(),
        remove: () => {
          rowMiddlewareHelper.destroy();
          container.remove();
        }
      };
      (container as any).dialogElement = dialogElement;
      return dialogElement;
    });
    selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      list: document.createElement('ul'),
      peerType: ['dialogs'],
      middlewareHelperLoader: middlewareHelper,
      listMiddlewareHelper,
      multiSelect: 'disabled',
      selected: new Set(),
      renderedPeerIds: new Set(),
      pendingLists: new Set(),
      channelParticipantsSkipped: new Set(),
      wrapSubtitle: vi.fn(async() => document.createTextNode('Subtitle'))
    });
    document.body.append(selector.list);
  });

  afterEach(() => {
    middlewareHelper.destroy();
    listMiddlewareHelper.destroy();
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('keeps rows detached until the title, avatar, subtitle and customization are ready', async() => {
    const subtitle = deferredPromise<HTMLElement>();
    const customization = deferredPromise<void>();
    Object.assign(selector, {
      getSubtitleForElement: () => subtitle,
      processElementAfter: () => customization
    });
    const rendering = render([peerId(1)]);
    let finished = false;
    rendering.then(() => finished = true);
    expect(selector.list.childElementCount).toBe(0);
    const subtitleElement = document.createElement('span');
    subtitleElement.textContent = 'Custom subtitle';
    subtitle.resolve(subtitleElement);
    customization.resolve();
    await vi.waitFor(() => expect(mocks.addDialogNew.mock.results[0].value.dom.lastMessageSpan.textContent).toBe('Custom subtitle'));
    expect(finished).toBe(false);
    expect(selector.list.childElementCount).toBe(0);
    titles.get(peerId(1))!.resolve();
    await Promise.resolve();
    expect(selector.list.childElementCount).toBe(0);
    avatars.get(peerId(1))!.resolve();
    await rendering;
    expect(selector.list.textContent).toBe('TitleAvatarCustom subtitle');
  });

  it.each([true, false])('preserves batch order when append is %s despite out-of-order readiness', async(append) => {
    const existing = document.createElement('a');
    existing.dataset.peerId = '9';
    selector.list.append(existing);
    const rendering = render([peerId(1), peerId(2)], append);
    titles.get(peerId(2))!.resolve();
    avatars.get(peerId(2))!.resolve();
    await Promise.resolve();
    expect(selector.list.children).toHaveLength(1);
    titles.get(peerId(1))!.resolve();
    avatars.get(peerId(1))!.resolve();
    await rendering;
    expect([...selector.list.children].map((element) => (element as HTMLElement).dataset.peerId))
    .toEqual(append ? ['9', '1', '2'] : ['2', '1', '9']);
  });

  it.each(['subtitle', 'customization'])('waits for %s even when the title and avatar are ready', async(stage) => {
    const ready = deferredPromise<void>();
    const processElementAfter = vi.fn(async() => {
      if(stage === 'customization') await ready;
    });
    Object.assign(selector, {
      getSubtitleForElement: async() => {
        if(stage === 'subtitle') await ready;
        return document.createElement('span');
      },
      processElementAfter
    });
    const rendering = render([peerId(1)]);
    titles.get(peerId(1))!.resolve();
    avatars.get(peerId(1))!.resolve();
    if(stage === 'customization') await vi.waitFor(() => expect(processElementAfter).toHaveBeenCalled());
    expect(selector.list.children).toHaveLength(0);
    ready.resolve();
    await rendering;
    expect(selector.list.children).toHaveLength(1);
  });

  it.each([true, false])('preserves insertion order across concurrent batches when append is %s', async(append) => {
    const first = render([peerId(1)], append);
    const second = render([peerId(2)], append);
    titles.get(peerId(2))!.resolve();
    avatars.get(peerId(2))!.resolve();
    await second;
    titles.get(peerId(1))!.resolve();
    avatars.get(peerId(1))!.resolve();
    await first;
    expect([...selector.list.children].map((element) => (element as HTMLElement).dataset.peerId))
    .toEqual(append ? ['1', '2'] : ['2', '1']);
  });

  it('uses the current selection when a pending row becomes visible', async() => {
    selector.multiSelect = 'enabled';
    selector.selected.add(peerId(1));
    const rendering = render([peerId(1), peerId(2)]);
    selector.selected.delete(peerId(1));
    selector.selected.add(peerId(2));
    for(const ready of [...titles.values(), ...avatars.values()]) ready.resolve();
    await rendering;
    expect([...selector.list.querySelectorAll('input')].map((input) => input.checked)).toEqual([false, true]);
  });

  it('does not create stale rows if a search changes during contact filtering', async() => {
    const filtered = deferredPromise<boolean>();
    Object.assign(selector, {
      peerType: ['contacts'],
      loadedWhat: {contacts: true},
      managers: {appUsersManager: {isNonContactUser: () => filtered}}
    });
    const rendering = render([peerId(1)]);
    middlewareHelper.clean();
    filtered.resolve(true);
    await rendering;
    expect(mocks.addDialogNew).not.toHaveBeenCalled();
  });

  it('removes the row of a peer, not their name in a row above', async() => {
    const above = document.createElement('a');
    above.dataset.peerId = '1';
    const name = document.createElement('span');
    name.dataset.peerId = '2';
    above.append(name);
    const row = document.createElement('a');
    row.dataset.peerId = '2';
    selector.list.append(above, row);
    Object.assign(selector, {promise: Promise.resolve()});

    selector.deletePeerId(peerId(2));
    expect([...selector.list.children]).toEqual([above]);
    expect(name.isConnected).toBe(true);
  });

  it('does not wait for or reinsert a peer removed while its row was loading', async() => {
    const subtitle = deferredPromise<HTMLElement>();
    const processElementAfter = vi.fn();
    Object.assign(selector, {
      getSubtitleForElement: (key: PeerId) => key === peerId(1) ? subtitle : document.createElement('span'),
      processElementAfter
    });
    const rendering = render([peerId(1), peerId(2)]);
    Object.assign(selector, {promise: rendering});
    selector.deletePeerId(peerId(1));
    titles.get(peerId(2))!.resolve();
    avatars.get(peerId(2))!.resolve();
    await rendering;
    expect([...selector.list.children].map((element) => (element as HTMLElement).dataset.peerId)).toEqual(['2']);
    expect((selector as any).pendingLists.size).toBe(0);
    subtitle.resolve(document.createElement('span'));
    await subtitle;
    expect(processElementAfter.mock.calls.map(([key]) => key)).toEqual([peerId(2)]);
  });

  it.each(['clean', 'destroy'] as const)('discards a pending batch after middleware %s', async(action) => {
    const oldList = selector.list;
    const rendering = render([peerId(1)]);
    const rowAlive = mocks.addDialogNew.mock.results[0].value.middlewareHelper.get();
    middlewareHelper[action]();
    selector.list = document.createElement('ul');
    document.body.append(selector.list);
    await rendering;
    expect(oldList.children).toHaveLength(0);
    expect(oldList.childNodes).toHaveLength(0);
    expect(selector.list.children).toHaveLength(0);
    expect(rowAlive()).toBe(false);
  });

  it('keeps shown rows alive while a new search is on its way, until their list goes', async() => {
    const rendering = render([peerId(1)]);
    for(const ready of [...titles.values(), ...avatars.values()]) ready.resolve();
    await rendering;
    const rowAlive = mocks.addDialogNew.mock.results[0].value.middlewareHelper.get();
    middlewareHelper.clean();
    expect(rowAlive()).toBe(true);
    listMiddlewareHelper.destroy();
    expect(rowAlive()).toBe(false);
  });
  it('titles each source\'s rows once, and puts a member joining first under the members\' title', async() => {
    const renderStage = (ids: PeerId[], append: boolean | undefined, stage: string): Promise<void> => (selector as any).renderResults(ids, append, stage);
    const ready = (ids: number[]) => ids.forEach((id) => {
      titles.get(peerId(id))!.resolve();
      avatars.get(peerId(id))!.resolve();
    });
    Object.assign(selector, {
      query: '',
      getStageHeader: (stage: string) => stage === 'channelParticipants' ? 'VoiceChat.Invite.Members' : stage === 'contacts' ? 'Contacts' : undefined
    });
    const order = () => Array.from(selector.list.children, (child) => {
      const element = child as HTMLElement;
      return element.classList.contains('selector-list-header') ? 'header' : element.dataset.peerId;
    });

    let rendering = renderStage([peerId(1), peerId(2)], undefined, 'channelParticipants');
    ready([1, 2]);
    await rendering;
    rendering = renderStage([peerId(3)], undefined, 'contacts');
    ready([3]);
    await rendering;
    rendering = renderStage([peerId(4)], undefined, 'contacts');
    ready([4]);
    await rendering;
    rendering = renderStage([peerId(5)], false, 'channelParticipants');
    ready([5]);
    await rendering;

    expect(order()).toEqual(['header', '5', '1', '2', 'header', '3', '4']);
    expect((selector as any).getRowCount()).toBe(5);
  });

  it('loads the members before the contacts when asked to', () => {
    const stages: string[] = [];
    Object.assign(selector, {
      peerType: ['channelParticipants', 'contacts'],
      channelParticipantsFirst: true,
      loadedWhat: {channelParticipants: false, contacts: false},
      folderId: 0,
      getMoreSomething: (stage: string) => {
        stages.push(stage);
        return new Promise(() => {});
      }
    });
    (selector as any)._getMoreResults();
    expect(stages).toEqual(['channelParticipants']);
  });
});

describe('selector contacts search', () => {
  type Found = {my_results: PeerId[], results: PeerId[]};
  const ids = (...list: number[]) => list.map((id) => id.toPeerId());
  const makeRow = (peerId: PeerId) => {
    const row = document.createElement('a');
    row.dataset.peerId = '' + peerId;
    return row;
  };

  function search(contacts: PeerId[]) {
    const answer = deferredPromise<Found>();
    const oldList = document.createElement('ul');
    oldList.append(makeRow((9).toPeerId()));
    document.body.append(oldList);
    const processPlaceholderOnResults = vi.fn();
    const selector: any = Object.assign(Object.create(AppSelectPeers.prototype), {
      peerType: ['contacts'],
      query: 'ann',
      folderId: 0,
      list: document.createElement('ul'),
      oldList,
      loadedWhat: {contacts: false},
      tempIds: {},
      renderedPeerIds: new Set(),
      middlewareHelperLoader: getMiddleware(),
      processPlaceholderOnResults,
      checkForTriggers: vi.fn(),
      renderResultsFunc: async(peerIds: PeerId[]) => {
        for(const peerId of peerIds) {
          if(selector.renderedPeerIds.has(peerId)) continue;
          selector.renderedPeerIds.add(peerId);
          selector.list.append(makeRow(peerId));
        }
      },
      managers: {appUsersManager: {
        getContactsPeerIds: async() => contacts,
        searchContacts: () => answer
      }}
    });

    return {
      selector,
      answer,
      processPlaceholderOnResults,
      loaded: selector.getMoreResults() as Promise<void>,
      shown: () => Array.from(document.querySelectorAll<HTMLElement>('ul > a'), (row) => row.dataset.peerId!.toPeerId())
    };
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  it('shows the contacts found here before the server answers, and adds the others after them', async() => {
    const {answer, loaded, shown} = search(ids(1, 2));
    await vi.waitFor(() => expect(shown()).toEqual(ids(1, 2)));

    answer.resolve({my_results: ids(2, 3), results: ids(4)});
    await loaded;
    expect(shown()).toEqual(ids(1, 2, 3, 4));
  });

  it('takes the previous rows away when nothing is found here, and says so only once the server has answered', async() => {
    const {answer, loaded, shown, processPlaceholderOnResults} = search([]);
    await vi.waitFor(() => expect(shown()).toEqual([]));
    expect(processPlaceholderOnResults).not.toHaveBeenCalled();

    answer.resolve({my_results: [], results: []});
    await loaded;
    expect(processPlaceholderOnResults).toHaveBeenCalledTimes(1);
  });

  // * tdesktop's PeerListContent: `_searchLoading` while there are no rows and the search is on its way
  it('says it is loading while nothing is found here and the server is answering, till a newer search', async() => {
    const isLoading = () => document.body.textContent === 'Loading';
    const {answer, loaded, shown} = search([]);
    await vi.waitFor(() => expect(isLoading()).toBe(true));
    answer.resolve({my_results: [], results: ids(4)});
    await loaded;
    expect(shown()).toEqual(ids(4));
    expect(isLoading()).toBe(false);

    document.body.replaceChildren();
    const {selector} = search([]);
    await vi.waitFor(() => expect(isLoading()).toBe(true));
    selector.middlewareHelperLoader.clean();
    expect(isLoading()).toBe(false);

    document.body.replaceChildren();
    const found = search(ids(1));
    await vi.waitFor(() => expect(found.shown()).toEqual(ids(1)));
    expect(document.body.textContent).toBe('');
  });

  it('keeps the contacts found here when the server refuses the search', async() => {
    const {selector, answer, loaded, shown} = search(ids(1, 2));
    answer.reject(new Error('refused'));
    await loaded;
    expect(shown()).toEqual(ids(1, 2));
    expect(selector.loadedWhat.contacts).toBe(true);
  });

  it('adds nothing to a selector closed before the server answers', async() => {
    const {selector, answer, loaded, shown} = search(ids(1));
    await vi.waitFor(() => expect(shown()).toEqual(ids(1)));

    Object.assign(selector, {middlewareHelper: getMiddleware(), listenerSetter: {removeAll: vi.fn()}});
    selector.destroy();
    answer.resolve({my_results: [], results: ids(4)});
    await loaded;
    expect(shown()).toEqual(ids(1));
  });

  it('drops the answer to a search typed over', async() => {
    const {selector, answer, loaded, shown} = search(ids(1));
    await vi.waitFor(() => expect(shown()).toEqual(ids(1)));

    ++selector.tempIds.contacts;
    answer.resolve({my_results: [], results: ids(4)});
    await loaded;
    expect(shown()).toEqual(ids(1));
  });
});

describe('selector folder paging', () => {
  const PINNED_INDEX = 1e9;

  // * the first page's last chat is pinned among all chats, and is an ordinary one in the folder
  async function getOffsets(fields: object = {}) {
    const offsets: number[] = [];
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      folderId: 7,
      selectedFolderId: 7,
      offsetIndex: 0,
      query: '',
      peerType: ['dialogs'],
      tempIds: {},
      loadedWhat: {dialogs: false, archived: false, contacts: false},
      renderedPeerIds: new Set(),
      renderSaved: async() => {},
      renderResultsFunc: async() => {},
      managers: {
        dialogsStorage: {
          getDialogs: async({offsetIndex}: {offsetIndex: number}) => {
            offsets.push(offsetIndex);
            // * a wrong place gives the first page again: a few times are enough to see it
            const isEnd = offsetIndex === 100 || offsets.length === 5;
            return {dialogs: isEnd ? [] : [{peerId: 5, index_0: PINNED_INDEX, index_3: 100}], isEnd};
          },
          getDialogIndexKeyByFilterId: async() => 'index_3'
        }
      },
      ...fields
    });

    await selector.getMoreDialogs();
    return offsets;
  }

  it('goes on from the last chat\'s place in the folder, not from its place among all chats', async() => {
    expect(await getOffsets()).toEqual([0, 100]);
  });

  it('goes on to the next page when the rights leave none of the first one\'s chats', async() => {
    expect(await getOffsets({chatRightsActions: ['send_plain'], filterByRights: async() => false})).toEqual([0, 100]);
  });
});

it('shows those already in the group ticked, and leaves them out of the choice when pressed', async() => {
  const [member, other] = [1, 2].map((id) => id.toPeerId());
  const middlewareHelper = getMiddleware();
  registerHotReloadGuard({appDialogsManager: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: ({peerId, container}: {peerId: PeerId, container: HTMLElement}) => {
      const row = document.createElement('a');
      row.className = 'row';
      row.dataset.peerId = '' + peerId;
      container.append(row);
      return {container: row, dom: {containerEl: row, lastMessageSpan: document.createElement('span')}};
    }
  } as any});
  const selector = new AppSelectPeers({
    appendTo: document.body,
    managers: {} as any,
    middleware: middlewareHelper.get(),
    peerType: ['contacts'],
    lockedPeerIds: new Set([member]),
    getSubtitleForElement: () => document.createElement('span'),
    noSearch: true,
    noPlaceholder: true,
    noInstantLoad: true
  });
  await selector.renderResultsFunc([member, other]);

  const [memberRow, otherRow] = [...selector.list.children] as HTMLElement[];
  expect([memberRow, otherRow].map((row) => {
    const {checked, disabled} = row.querySelector('input')!;
    return {checked, disabled, ariaDisabled: row.getAttribute('aria-disabled')};
  })).toEqual([
    {checked: true, disabled: true, ariaDisabled: 'true'},
    {checked: false, disabled: false, ariaDisabled: null}
  ]);

  simulateClickEvent(memberRow);
  simulateClickEvent(otherRow);
  await vi.waitFor(() => expect(selector.getSelected()).toEqual([other]));
  expect(memberRow.querySelector('input')!.checked).toBe(true);
  middlewareHelper.destroy();
});

describe('selector channel members paging', () => {
  const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => (from + i).toPeerId());

  function makeSelector(members: PeerId[], excluded: Set<PeerId> = new Set()) {
    const list = document.createElement('ul');
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      peerType: ['channelParticipants'],
      peerId: (77).toPeerId(true),
      query: '',
      list,
      loadedWhat: {channelParticipants: false},
      tempIds: {},
      participants: new Map(),
      channelParticipantsSkipped: new Set(),
      pendingLists: new Set(),
      renderedPeerIds: new Set(),
      processPlaceholderOnResults: vi.fn(),
      checkForTriggers: vi.fn(),
      scrollable: {onScroll: vi.fn()},
      renderResultsFunc: vi.fn(async(peerIds: PeerId[], append?: boolean) => {
        for(const peerId of peerIds) {
          if(excluded.has(peerId) || list.querySelector(`[data-peer-id="${peerId}"]`)) continue;
          const row = document.createElement('a');
          row.dataset.peerId = '' + peerId;
          list[append === false ? 'prepend' : 'append'](row);
        }
      }),
      managers: {appProfileManager: {getParticipants: vi.fn(async({offset, limit}: {offset: number, limit: number}) => ({
        _: 'channels.channelParticipants',
        count: members.length,
        participants: members.slice(offset, offset + limit).map((peerId) => ({
          _: 'channelParticipant',
          user_id: peerId.toUserId(),
          date: 0
        })),
        chats: [],
        users: []
      }))}}
    });

    return {
      selector,
      loadAll: async() => {
        for(let i = 0; i < 20 && !selector.loadedWhat.channelParticipants; ++i) {
          await selector.getMoreChannelParticipants();
        }
      },
      rows: () => Array.from(list.children, (row) => (row as HTMLElement).dataset.peerId!.toPeerId()),
      offsets: (): number[] => selector.managers.appProfileManager.getParticipants.mock.calls.map(([{offset}]: any) => offset),
      leave: (peerId: PeerId) => {
        members.splice(members.indexOf(peerId), 1);
        selector.participants.delete(peerId);
        selector.deletePeerId(peerId);
      }
    };
  }

  it('goes on to the next stage where the members end, though none of them matched', async() => {
    const {selector, rows} = makeSelector([]);
    const found = (5).toPeerId();
    const getMoreCustom = vi.fn(async() => ({result: [found], isEnd: true}));
    Object.assign(selector, {
      peerType: ['channelParticipants', 'custom'],
      query: 'bot',
      loadedWhat: {channelParticipants: false, custom: false},
      middlewareHelperLoader: getMiddleware(),
      getMoreCustom
    });

    await selector._getMoreResults();
    expect(getMoreCustom).toHaveBeenCalledWith('bot', expect.any(Function));
    expect(rows()).toEqual([found]);
    expect(selector.loadedWhat).toEqual({channelParticipants: true, custom: true});
  });

  it('leaves the next stage to a newer search', async() => {
    const {selector} = makeSelector([]);
    const getMoreCustom = vi.fn(async() => ({result: [] as PeerId[], isEnd: true}));
    const middlewareHelperLoader = getMiddleware();
    Object.assign(selector, {
      peerType: ['channelParticipants', 'custom'],
      query: 'bot',
      loadedWhat: {channelParticipants: false, custom: false},
      middlewareHelperLoader,
      getMoreCustom
    });

    const promise = selector._getMoreResults();
    middlewareHelperLoader.clean();
    await promise;
    expect(getMoreCustom).not.toHaveBeenCalled();
  });

  it('leaves a newer search its own custom stage when the previous one is still rendering', async() => {
    const {selector} = makeSelector([]);
    const rendered = deferredPromise<void>();
    const renderResultsFunc = vi.fn(() => rendered);
    Object.assign(selector, {
      peerType: ['channelParticipants', 'custom'],
      query: 'bot',
      loadedWhat: {channelParticipants: true, custom: false},
      getMoreCustom: async() => ({result: [(5).toPeerId()], isEnd: true}),
      renderResultsFunc
    });

    const stage = selector._getMoreCustom();
    await vi.waitFor(() => expect(renderResultsFunc).toHaveBeenCalled());
    for(const type in selector.tempIds) ++selector.tempIds[type];
    selector.loadedWhat = {channelParticipants: false, custom: false};
    rendered.resolve();
    await stage;
    expect(selector.loadedWhat).toEqual({channelParticipants: false, custom: false});
  });

  it('pages on past members that got no row, and gives up the place of one that left', async() => {
    const members = range(1, 120);
    const excluded = new Set([...range(1, 50), (60).toPeerId()]);
    const {selector, loadAll, rows, offsets, leave} = makeSelector(members, excluded);

    await selector.getMoreChannelParticipants();
    await selector.getMoreChannelParticipants();
    expect(offsets()).toEqual([0, 50]);

    leave((3).toPeerId());
    await loadAll();

    expect(offsets()).toEqual([0, 50, 99]);
    expect(rows()).toEqual(range(51, 120).filter((peerId) => peerId !== (60).toPeerId()));
    expect(selector.loadedWhat.channelParticipants).toBe(true);
  });

  it('lists everyone when a member joins before the page boundary and leaves after the next page', async() => {
    const members = range(1, 200);
    const {selector, loadAll, rows, leave} = makeSelector(members);

    await selector.getMoreChannelParticipants();
    const joined = (201).toPeerId();
    members.unshift(joined);
    await selector.renderResultsFunc([joined], false);
    await selector.getMoreChannelParticipants();
    leave(joined);
    await loadAll();

    expect(rows()).toEqual(range(1, 200));
  });

  it('goes on to the next page as the rows of the first one are taken out, and says the list is empty only at its end', async() => {
    const {selector, rows} = makeSelector([]);
    const pages = [range(1, 2), range(3, 3)];
    const getMoreCustom = vi.fn(async() => ({result: pages.shift()!, isEnd: !pages.length}));
    const saidEmpty = vi.fn();
    Object.assign(selector, {
      peerType: ['custom'],
      loadedWhat: {custom: false},
      middlewareHelperLoader: getMiddleware(),
      getMoreCustom,
      processPlaceholderOnResults: () => {
        if(!rows().length) saidEmpty();
      }
    });
    await selector.getMoreResults();
    expect(rows()).toEqual(range(1, 2));

    selector.deletePeerId((1).toPeerId());
    expect(selector.scrollable.onScroll).toHaveBeenCalledOnce();

    selector.deletePeerId((2).toPeerId());
    await vi.waitFor(() => expect(rows()).toEqual(range(3, 3)));
    expect(saidEmpty).not.toHaveBeenCalled();

    await selector.promise;
    selector.deletePeerId((3).toPeerId());
    expect(saidEmpty).toHaveBeenCalledOnce();
    expect(getMoreCustom).toHaveBeenCalledTimes(2);
  });

  it('does not count the answer of a search typed over', async() => {
    const {selector} = makeSelector(range(1, 5), new Set(range(1, 5)));
    const answer = deferredPromise<any>();
    selector.managers.appProfileManager.getParticipants.mockReturnValueOnce(answer);
    const loading = selector.getMoreChannelParticipants();
    ++selector.tempIds.channelParticipants;
    answer.resolve({_: 'channels.channelParticipants', count: 5, participants: [], chats: [], users: []});
    await loading;

    expect(selector.channelParticipantsSkipped.size).toBe(0);
    expect(selector.loadedWhat.channelParticipants).toBe(false);
    expect(selector.renderResultsFunc).not.toHaveBeenCalled();
  });
});

describe('people offered in a selector', () => {
  afterEach(() => {
    delete (apiManagerProxy as any).getPeer;
  });

  it.each([
    [['send_plain'], [true, false, false, false]],
    [['send_photos'], [true, false, false, false]],
    [['send_docs', 'send_plain'], [true, false, false, false]],
    [['embed_links'], [true, false, false, false]],
    [['change_info'], [true, true, true, true]]
  ])('to do %o: deleted accounts, Replies and Verification Codes are left out only where a message is sent', async(chatRightsActions, offered) => {
    const users: {[id: number]: any} = {
      5: {_: 'user', id: 5, pFlags: {}},
      6: {_: 'user', id: 6, pFlags: {deleted: true}},
      [REPLIES_PEER_ID]: {_: 'user', id: REPLIES_PEER_ID, pFlags: {}},
      [VERIFICATION_CODES_BOT_ID]: {_: 'user', id: VERIFICATION_CODES_BOT_ID, pFlags: {}}
    };
    Object.assign(apiManagerProxy, {getPeer: (peerId: PeerId) => users[peerId]});
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {chatRightsActions});

    expect(await Promise.all([5, 6, REPLIES_PEER_ID, VERIFICATION_CODES_BOT_ID].map((id) => selector.filterByRights(id.toPeerId())))).toEqual(offered);
  });
});

test('a deleted account kept in the contacts is not offered to send a photo to', async() => {
  Object.assign(apiManagerProxy, {getPeer: (peerId: PeerId) => ({_: 'user', id: peerId, pFlags: peerId === 6 ? {deleted: true} : {}})});
  onTestFinished(() => {
    delete (apiManagerProxy as any).getPeer;
  });
  const renderResultsFunc = vi.fn();
  const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
    canLoadContacts: () => true,
    peerType: ['dialogs', 'contacts'],
    query: '',
    chatRightsActions: ['send_photos'],
    getTempId: () => ({middleware: () => true}),
    managers: {appUsersManager: {getContactsPeerIds: async() => [5, 6]}},
    loadedWhat: {},
    renderResultsFunc
  });
  await selector.getMoreContacts();
  expect(renderResultsFunc).toHaveBeenCalledWith([5], undefined, 'contacts');
});

describe('a page all of whose rows are left out is not the end of the list', () => {
  const make = (overrides: object) => Object.assign(Object.create(AppSelectPeers.prototype), {
    canLoadContacts: () => true,
    getTempId: () => ({middleware: () => true}),
    renderResultsFunc: vi.fn(),
    query: '',
    loadedWhat: {},
    ...overrides
  });

  test('of contacts', async() => {
    const contacts = Array.from({length: 500}, (_, i) => i + 1);
    const selector = make({peerType: ['contacts'], managers: {appUsersManager: {getContactsPeerIds: async() => contacts}}});
    await selector.getMoreContacts();
    expect(selector.loadedWhat).toEqual({contacts: false});
    while(selector.cachedContacts.length) await selector.getMoreContacts();
    expect(selector.loadedWhat).toEqual({contacts: true});
  });

  test('of a list of its own', async() => {
    const getMoreCustom = vi.fn().mockResolvedValueOnce({result: [], isEnd: false}).mockResolvedValueOnce({result: [], isEnd: true});
    const selector = make({peerType: ['custom'], getMoreCustom});
    await selector._getMoreCustom();
    expect(selector.loadedWhat).toEqual({custom: false});
    await selector._getMoreCustom();
    expect(selector.loadedWhat).toEqual({custom: true});
  });
});

describe('a choice in a selector that does not select several', () => {
  it.each(['disabled', 'hidden'])('can be taken back, so the next one is made alone (%s)', (multiSelect) => {
    const onChange = vi.fn();
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      container: document.createElement('div'),
      selected: new Set(),
      changes: [],
      multiSelect,
      multiSelectWasHidden: multiSelect === 'hidden',
      onChange
    });
    const [refused, next] = [(1).toPeerId(), (2).toPeerId()];

    selector.add({key: refused});
    selector.removeBatch([refused]);
    selector.add({key: next});

    expect(selector.getSelected()).toEqual([next]);
    expect(onChange.mock.calls).toEqual([
      [1, [{key: refused, add: true}]],
      [0, [{key: refused, add: false}]],
      [1, [{key: next, add: true}]]
    ]);
  });
});
