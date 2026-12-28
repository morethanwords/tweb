// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import type {ChannelParticipant} from '@layer';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => {
  class IntersectionObserverMock {
    public disconnect() {}
    public observe() {}
    public unobserve() {}
  }

  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    value: IntersectionObserverMock
  });
  Object.defineProperty(globalThis, 'CSS', {
    configurable: true,
    value: {supports: () => false}
  });

  return {
    collected: undefined as Promise<void> | undefined,
    confirmationPopup: vi.fn(),
    contextMenuOptions: undefined as any,
    createParticipantContextMenu: vi.fn(),
    createSelectorForParticipants: vi.fn(),
    createSelectorForTab: vi.fn(),
    getPeerTitle: vi.fn(),
    guard: vi.fn(),
    myId: undefined as unknown as PeerId,
    openRights: vi.fn(),
    participantSelectorOptions: undefined as any,
    popupOptions: undefined as any,
    selector: undefined as any,
    selectorOptions: undefined as any,
    showPickUserPopup: vi.fn(),
    tab: undefined as any,
    tabSelectorOptions: undefined as any,
    toastNew: vi.fn()
  };
});

vi.mock('@components/buttonTsx', () => {
  const makeButton = (props: {
    class?: string,
    icon?: string,
    onClick?: () => void
  }): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = props.class || '';
    if(props.icon) {
      button.dataset.icon = props.icon;
    }
    if(props.onClick) {
      button.addEventListener('click', props.onClick);
    }
    return button;
  };
  const Corner = (props: {class?: string, icon?: string, onClick?: () => void}): HTMLButtonElement => {
    const button = makeButton(props);
    button.classList.add('btn-corner');
    return button;
  };
  return {default: Object.assign(makeButton, {Corner})};
});

vi.mock('@components/communities/useCommunityTabGuard', () => ({
  default: mocks.guard
}));

vi.mock('@components/confirmationPopup', () => ({
  default: mocks.confirmationPopup
}));

vi.mock('@components/inputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('input');

    constructor() {
      this.container.append(this.input);
    }

    public get value() {
      return this.input.value;
    }

    public isValid() {
      return true;
    }

    public setOriginalValue(value: string) {
      this.input.value = value;
    }
  }
}));

// * a community has no member tags, and the editor's preview would bring the whole chat in
vi.mock('@components/memberTag/memberTagEditor', () => ({
  default: (): undefined => undefined
}));

vi.mock('@components/popups/channelsTooMuch', () => ({
  handleChannelsTooMuch: (callback: () => Promise<unknown>) => callback()
}));

vi.mock('@components/popups/datePicker', () => ({
  default: vi.fn()
}));

vi.mock('@components/popups/pickUser', () => ({
  default: (options: any) => {
    mocks.popupOptions = options;
    return mocks.showPickUserPopup(options);
  }
}));

vi.mock('@components/sidebarRight/tabs/participantsSelector', () => ({
  createSelectorForParticipants: (options: any) => {
    mocks.participantSelectorOptions = options;
    return mocks.createSelectorForParticipants(options);
  },
  createSelectorForTab: (options: any) => {
    mocks.tabSelectorOptions = options;
    mocks.selectorOptions = options;
    return mocks.createSelectorForTab(options);
  }
}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({
    collect: (promise: Promise<void>) => {
      mocks.collected = promise;
    }
  })
}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));

vi.mock('@components/solidJsTabs/tabs', () => ({
  openCommunityUserPermissionsTab: mocks.openRights,
  openUserPermissionsTab: vi.fn()
}));

vi.mock('@components/toast', () => ({
  toastNew: mocks.toastNew
}));

vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: mocks.getPeerTitle
}));

vi.mock('@components/wrappers/getUserStatusString', () => ({
  default: () => document.createTextNode('online')
}));

vi.mock('@components/wrappers/peerTitle', () => ({
  default: vi.fn(async() => document.createTextNode('Admin'))
}));

vi.mock('@components/wrappers/wrapDuration', () => ({
  wrapFormattedDuration: vi.fn()
}));

vi.mock('@helpers/dom/createParticipantContextMenu', () => ({
  default: (options: any) => {
    mocks.contextMenuOptions = options;
    return mocks.createParticipantContextMenu(options);
  }
}));

vi.mock('@lib/appDialogsManager', () => ({
  default: {
    createChatList: () => document.createElement('div'),
    addDialogNew: (options: {container: HTMLElement}) => {
      const row = document.createElement('div');
      row.classList.add('chatlist-chat');
      const lastMessageSpan = document.createElement('span');
      row.append(lastMessageSpan);
      options.container.append(row);
      return {dom: {lastMessageSpan}};
    }
  }
}));

vi.mock('@lib/apiManagerProxy', () => ({
  default: {}
}));

vi.mock('@lib/appImManager', () => ({
  default: {
    setInnerPeer: vi.fn()
  }
}));

vi.mock('@lib/langPack', async() => {
  const {mockI18nElement} = await import('@/tests/helpers/domMocks');
  return {
    default: {
      getIsRTL: () => false,
      format: (key: string) => key
    },
    i18n: (key: string) => document.createTextNode(key),
    i18n_: (options: {element: HTMLElement, key: string}) => mockI18nElement(options.element, options.key),
    _i18n: mockI18nElement
  };
});

vi.mock('@lib/rootScope', () => ({
  default: {
    addEventListener: vi.fn(),
    get myId() {
      return mocks.myId;
    },
    removeEventListener: vi.fn()
  }
}));

import ChatAdministrators from '@components/sidebarRight/tabs/chatAdministrators';
import UserPermissions from '@components/sidebarRight/tabs/userPermissions';
import RemovedUsers from '@components/sidebarRight/tabs/removedUsers';
import {makeBannedParticipant} from '@/tests/helpers/participants';
import * as mockedTabs from '@components/solidJsTabs/tabs';
import * as mockedAppDialogsManager from '@lib/appDialogsManager';
import * as mockedAppImManager from '@lib/appImManager';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// the code under test reads the top level from the registry, not from the modules mocked above
registerHotReloadGuard({
  appDialogsManager: (mockedAppDialogsManager as any).default,
  appImManager: (mockedAppImManager as any).default,
  tabs: {...mockedTabs} as any
});

const communityId = 10 as ChatId;
const participantId = (20 as UserId).toPeerId(false);

describe('community administrators shared tab', () => {
  function makeAdmin(): ChannelParticipant.channelParticipantAdmin {
    return {
      _: 'channelParticipantAdmin',
      pFlags: {can_edit: true},
      user_id: participantId.toUserId(),
      promoted_by: 1 as UserId,
      date: 1,
      admin_rights: {
        _: 'chatAdminRights',
        pFlags: {change_info: true}
      }
    };
  }

  let container: HTMLDivElement;
  let dispose: VoidFunction | undefined;
  let getParticipantCandidates: ReturnType<typeof vi.fn>;
  let getParticipants: ReturnType<typeof vi.fn>;
  let hasRights: ReturnType<typeof vi.fn>;
  let selector: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.myId = (1 as UserId).toPeerId(false);
    container = document.createElement('div');
    document.body.append(container);
    getParticipantCandidates = vi.fn().mockResolvedValue({
      participantIds: [participantId],
      nextOffset: {contacts: 1, recent: 0},
      isEnd: true
    });
    getParticipants = vi.fn().mockResolvedValue({
      _: 'channels.channelParticipants',
      count: 1,
      participants: [makeAdmin()],
      chats: [],
      users: []
    });
    hasRights = vi.fn().mockResolvedValue(true);
    selector = {
      deletePeerId: vi.fn(),
      list: document.createElement('ul'),
      participants: new Map(),
      renderResultsFunc: vi.fn(async() => undefined),
      scrollable: {
        append: vi.fn(),
        container: document.createElement('div')
      }
    };
    mocks.createSelectorForTab.mockImplementation(() => ({
      selector,
      loadPromise: Promise.resolve()
    }));
    mocks.showPickUserPopup.mockReturnValue({});
    mocks.collected = undefined;
    mocks.openRights.mockReset();
    const tabContent = document.createElement('div');
    const tabContainer = document.createElement('div');
    mocks.tab = {
      close: vi.fn(),
      container: tabContainer,
      content: tabContent,
      listenerSetter: {},
      managers: {
        appCommunitiesManager: {
          getParticipantCandidates,
          hasRights
        },
        appProfileManager: {
          getChannelParticipants: getParticipants
        }
      },
      middlewareHelper: {
        get: () => () => true
      },
      payload: {communityId},
      slider: {
        createTab: vi.fn(() => ({open: mocks.openRights}))
      }
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
  });

  it('reuses the chat selector, search, add popup and rights navigation', async() => {
    dispose = render(() => <ChatAdministrators />, container);
    await mocks.collected;

    expect(mocks.guard).toHaveBeenCalledWith(mocks.tab, communityId);
    expect(hasRights).toHaveBeenCalledWith(communityId, 'add_admins');
    expect(mocks.createSelectorForParticipants).not.toHaveBeenCalled();
    expect(mocks.createSelectorForTab).toHaveBeenCalledOnce();
    expect(mocks.selectorOptions.peerType).toEqual(['custom']);
    expect(mocks.tab.container.classList).toContain('edit-peer-container');
    expect(mocks.tab.container.classList)
    .toContain('chat-administrators-container');

    const result = await mocks.selectorOptions.getMoreCustom(
      'alice',
      () => true
    );
    expect(getParticipants).toHaveBeenCalledWith({
      id: communityId,
      filter: {
        _: 'channelParticipantsAdmins',
        q: 'alice'
      },
      offset: 0,
      limit: 50
    });
    expect(result).toEqual({result: [participantId], isEnd: true});
    expect(selector.participants.get(participantId)).toEqual(makeAdmin());

    mocks.selectorOptions.onSelect(participantId);
    expect(mocks.openRights).toHaveBeenCalledWith(
      mocks.tab.slider,
      communityId,
      participantId,
      makeAdmin(),
      expect.any(Function)
    );

    const addButton = mocks.tab.content.querySelector(
      '[data-icon="addmember_filled"]'
    ) as HTMLButtonElement;
    addButton.click();
    expect(mocks.showPickUserPopup).toHaveBeenCalledWith(
      expect.objectContaining({
        titleLangKey: 'Administrators',
        peerType: ['custom'],
        placeholder: 'SearchPlaceholder'
      })
    );
    const pickerOptions = mocks.showPickUserPopup.mock.calls[0][0];
    await expect(pickerOptions.getMoreCustom('', () => true))
    .resolves.toEqual({result: [participantId], isEnd: true});
    expect(getParticipantCandidates).toHaveBeenCalledWith({
      communityId,
      query: '',
      offset: {contacts: 0, recent: 0},
      limit: 50
    });
  });

  it('does not finish initialization after the Solid root is disposed', async() => {
    let resolveRights!: (value: boolean) => void;
    hasRights.mockReturnValue(new Promise<boolean>((resolve) => {
      resolveRights = resolve;
    }));
    dispose = render(() => <ChatAdministrators />, container);
    const collected = mocks.collected;

    dispose();
    dispose = undefined;
    resolveRights(true);
    await collected;

    expect(mocks.createSelectorForTab).not.toHaveBeenCalled();
    expect(mocks.tab.content.childElementCount).toBe(0);
    expect(mocks.tab.container.classList)
    .not.toContain('chat-administrators-container');
  });
});

describe('community admin rights shared tab', () => {
  const waitForStateUpdate = () => new Promise((resolve) => {
    setTimeout(resolve, 250);
  });

  let container: HTMLElement;
  let dispose: VoidFunction | undefined;
  let editAdmin: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.confirmationPopup.mockResolvedValue(undefined);
    container = document.createElement('div');
    document.body.append(container);
    mocks.myId = (1 as UserId).toPeerId(false);
    editAdmin = vi.fn().mockResolvedValue(undefined);

    const header = document.createElement('div');
    const content = document.createElement('div');
    const scrollable = document.createElement('div');
    const listenerSetter = {
      add: (target: EventTarget) => (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: AddEventListenerOptions
      ) => {
        target.addEventListener(type, listener, options);
        return () => target.removeEventListener(type, listener, options);
      },
      removeManual: (
        target: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: AddEventListenerOptions
      ) => target.removeEventListener(type, listener, options),
      addCleanup: () => () => true
    };
    const middleware = {
      onDestroy: vi.fn(),
      // the sections are mounted through wrapSolidComponent, which parks its dispose here
      onClean: vi.fn()
    };
    const participant = {
      _: 'channelParticipantAdmin',
      pFlags: {can_edit: true},
      user_id: participantId.toUserId(),
      promoted_by: mocks.myId.toUserId(),
      date: 1,
      admin_rights: {
        _: 'chatAdminRights',
        pFlags: {
          change_info: true,
          manage_linked_peers: true,
          ban_users: true,
          add_admins: true
        }
      },
      rank: 'Custom rank'
    };

    mocks.tab = {
      close: vi.fn(),
      container: document.createElement('div'),
      content,
      header,
      isConfirmationNeededOnClose: undefined,
      listenerSetter,
      managers: {
        appChatsManager: {
          editAdmin,
          getChat: vi.fn().mockResolvedValue({
            _: 'community',
            id: communityId,
            pFlags: {creator: true},
            title: 'Community',
            admin_rights: participant.admin_rights
          })
        },
        appCommunitiesManager: {
          reloadCommunity: vi.fn()
        },
        appUsersManager: {
          getUser: vi.fn().mockResolvedValue({
            _: 'user',
            id: participantId.toUserId(),
            pFlags: {},
            first_name: 'Admin'
          })
        }
      },
      middlewareHelper: {
        get: () => middleware
      },
      payload: {
        communityId,
        participantId,
        participant,
        editingAdmin: true,
        onUpdated: vi.fn()
      },
      scrollable
    };

    document.body.append(
      mocks.tab.container,
      header,
      content,
      scrollable
    );
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('uses the chat permissions layout and preserves the admin rank', async() => {
    dispose = render(() => <UserPermissions />, container);
    await mocks.collected;

    expect(mocks.guard).toHaveBeenCalledWith(mocks.tab, communityId);
    expect(mocks.tab.container.classList).toContain('edit-peer-container');
    expect(mocks.tab.container.classList)
    .toContain('user-permissions-container');
    const scrollable = mocks.tab.scrollable as HTMLElement;
    expect(scrollable.querySelector('.chatlist-chat')).not.toBeNull();
    expect(scrollable.querySelectorAll('input[type="checkbox"]'))
    .toHaveLength(4);
    expect(scrollable.querySelector('.input-wrapper')).toBeNull();

    await waitForStateUpdate();
    await mocks.tab.isConfirmationNeededOnClose();
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();

    const saveButton = (mocks.tab.header as HTMLElement)
    .querySelector<HTMLElement>('.appear-zoom')!;
    expect(saveButton.classList).not.toContain('appear-zoom--active');

    const rights = scrollable.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]'
    );
    rights[0].click();
    rights[1].click();
    await waitForStateUpdate();
    expect(saveButton.classList).toContain('appear-zoom--active');
    saveButton.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));

    await vi.waitFor(() => {
      expect(editAdmin).toHaveBeenCalledOnce();
      expect(mocks.tab.close).toHaveBeenCalledOnce();
    });
    expect(editAdmin).toHaveBeenCalledWith(
      communityId,
      mocks.tab.payload.participant,
      expect.objectContaining({
        _: 'chatAdminRights',
        pFlags: expect.not.objectContaining({
          change_info: true,
          manage_linked_peers: true
        })
      }),
      'Custom rank',
      true
    );
  });

  // the member tag a group's admin has is not looked at here
  it.each([
    ['ban_users', 'a channel', {broadcast: true}, false],
    ['manage_topics', 'a group without topics', {megagroup: true}, false],
    ['manage_topics', 'a group its bot is added to once more', {megagroup: true}, true]
  ] as const)('leaves an admin %s in %s when another right is changed', async(right, _where, pFlags, addingBot) => {
    const chatId = 12 as ChatId;
    const existingAdminRights = {_: 'chatAdminRights', pFlags: {change_info: true, [right]: true, other: true}};
    const participant = {
      ...mocks.tab.payload.participant,
      admin_rights: existingAdminRights
    };
    Object.assign(mocks.tab.managers.appChatsManager, {
      getChat: vi.fn().mockResolvedValue({
        _: 'channel',
        id: chatId,
        pFlags,
        title: 'Chat',
        admin_rights: {
          _: 'chatAdminRights',
          pFlags: {change_info: true, ban_users: true, manage_topics: true, manage_direct_messages: true, add_admins: true, other: true}
        }
      }),
      isChannel: vi.fn().mockResolvedValue(true)
    });
    mocks.tab.managers.appPeersManager = {isAnyGroup: vi.fn().mockResolvedValue(false)};
    mocks.tab.payload = {
      chatId,
      userId: participantId.toUserId(),
      participant,
      editingAdmin: true,
      ...(addingBot && {
        existingAdminRights,
        // it asks for `manage_direct_messages`, which has no box either: that one is not given in silence
        initialAdminRights: {...existingAdminRights, pFlags: {...existingAdminRights.pFlags, manage_direct_messages: true}},
        addingBot: {existingAdmin: true}
      })
    };

    dispose = render(() => <UserPermissions />, container);
    await mocks.collected;

    // the first box is of the chat's info
    (mocks.tab.scrollable as HTMLElement).querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    await waitForStateUpdate();
    (mocks.tab.header as HTMLElement).querySelector<HTMLElement>('.appear-zoom')!
    .dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));

    await vi.waitFor(() => expect(editAdmin).toHaveBeenCalledOnce());
    expect(editAdmin.mock.calls[0][2].pFlags).toEqual({[right]: true, other: true});
  });

  it('does not mark a read-only creator as changed on opening', async() => {
    mocks.tab.payload.participant = {
      _: 'channelParticipantCreator',
      pFlags: {},
      user_id: participantId.toUserId(),
      admin_rights: mocks.tab.payload.participant.admin_rights,
      rank: 'owner'
    };

    dispose = render(() => <UserPermissions />, container);
    await mocks.collected;
    await waitForStateUpdate();
    await mocks.tab.isConfirmationNeededOnClose();

    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(editAdmin).not.toHaveBeenCalled();
  });

  it('shows confirmation for a new admin with the initial rights', async() => {
    mocks.tab.payload.participant = undefined;

    dispose = render(() => <UserPermissions />, container);
    await mocks.collected;
    await waitForStateUpdate();

    const scrollable = mocks.tab.scrollable as HTMLElement;
    const saveButton = (mocks.tab.header as HTMLElement)
    .querySelector<HTMLElement>('.appear-zoom')!;
    expect(saveButton.classList).toContain('appear-zoom--active');
    expect(scrollable.querySelectorAll('input[type="checkbox"]'))
    .toHaveLength(4);
  });

  it('keeps a new admin when every visible right is disabled', async() => {
    mocks.tab.payload.participant = undefined;

    dispose = render(() => <UserPermissions />, container);
    await mocks.collected;

    const scrollable = mocks.tab.scrollable as HTMLElement;
    const rights = scrollable.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]'
    );
    rights.forEach((right) => {
      if(right.checked) {
        right.click();
      }
    });
    await waitForStateUpdate();

    const saveButton = (mocks.tab.header as HTMLElement)
    .querySelector<HTMLElement>('.appear-zoom')!;
    saveButton.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));

    await vi.waitFor(() => {
      expect(editAdmin).toHaveBeenCalledOnce();
      expect(mocks.tab.close).toHaveBeenCalledOnce();
    });
    expect(editAdmin).toHaveBeenCalledWith(
      communityId,
      participantId,
      {
        _: 'chatAdminRights',
        pFlags: {other: true}
      },
      '',
      true
    );
    expect(mocks.tab.payload.onUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        _: 'channelParticipantAdmin',
        admin_rights: {
          _: 'chatAdminRights',
          pFlags: {other: true}
        }
      })
    );
  });
});

describe('shared RemovedUsers tab', () => {
  const chatId = 11 as ChatId;

  function createSelector() {
    const list = document.createElement('div');
    const heightContainer = document.createElement('div');
    const scrollableContainer = document.createElement('div');
    const delimiter = document.createElement('div');
    delimiter.classList.add('gradient-delimiter');
    heightContainer.append(list);
    scrollableContainer.append(delimiter, heightContainer);
    const participants = new Map<PeerId, ChannelParticipant>();
    return {
      list,
      heightContainer,
      participants,
      scrollable: {
        container: scrollableContainer,
        append: (...elements: HTMLElement[]) => {
          scrollableContainer.append(...elements);
        }
      },
      deletePeerId: vi.fn((peerId: PeerId) => {
        list.querySelector(`[data-peer-id="${peerId}"]`)?.remove();
      }),
      getElementByKey: (peerId: PeerId) => {
        return list.querySelector(`[data-peer-id="${peerId}"]`);
      },
      renderResultsFunc: vi.fn(async(peerIds: PeerId[]) => {
        for(const peerId of peerIds) {
          const row = document.createElement('div');
          row.classList.add('row', 'chatlist-chat');
          row.dataset.peerId = '' + peerId;
          list.append(row);
        }
      })
    };
  }

  let container: HTMLDivElement;
  let dispose: VoidFunction | undefined;
  let getParticipant: ReturnType<typeof vi.fn>;
  let getParticipantCandidates: ReturnType<typeof vi.fn>;
  let getParticipantJoinedChats: ReturnType<typeof vi.fn>;
  let getParticipants: ReturnType<typeof vi.fn>;
  let toggleParticipantBanned: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.myId = (1 as UserId).toPeerId(false);
    container = document.createElement('div');
    document.body.append(container);
    mocks.selector = createSelector();
    mocks.collected = undefined;
    mocks.contextMenuOptions = undefined;
    mocks.participantSelectorOptions = undefined;
    mocks.popupOptions = undefined;
    mocks.tabSelectorOptions = undefined;
    mocks.confirmationPopup.mockResolvedValue(undefined);
    mocks.getPeerTitle.mockResolvedValue('Alice');
    mocks.createSelectorForParticipants.mockImplementation(() => ({
      selector: mocks.selector,
      loadPromise: Promise.resolve()
    }));
    mocks.createSelectorForTab.mockImplementation(() => ({
      selector: mocks.selector,
      loadPromise: Promise.resolve()
    }));
    mocks.showPickUserPopup.mockReturnValue({
      selector: {
        participants: new Map()
      }
    });

    getParticipant = vi.fn();
    getParticipantCandidates = vi.fn().mockResolvedValue({
      participantIds: [participantId],
      nextOffset: {contacts: 1, recent: 0},
      isEnd: true
    });
    getParticipantJoinedChats = vi.fn().mockResolvedValue({
      _: 'communities.participantJoinedChats',
      creator_chat_ids: [],
      joined_chat_ids: [],
      chats: [],
      users: []
    });
    getParticipants = vi.fn().mockResolvedValue({
      _: 'channels.channelParticipants',
      count: 0,
      participants: [],
      chats: [],
      users: []
    });
    toggleParticipantBanned = vi.fn().mockResolvedValue(undefined);
    mocks.tab = {
      close: vi.fn(),
      container: document.createElement('div'),
      content: document.createElement('div'),
      listenerSetter: {
        add: (element: HTMLElement) => (
          event: string,
          listener: EventListener
        ) => element.addEventListener(event, listener),
        removeManual: (element: HTMLElement) => (
          event: string,
          listener: EventListener
        ) => element.removeEventListener(event, listener)
      },
      managers: {
        appChatsManager: {
          getChat: vi.fn(),
          isBroadcast: vi.fn(),
          kickFromChat: vi.fn()
        },
        appCommunitiesManager: {
          getParticipantCandidates,
          getParticipantJoinedChats,
          hasRights: vi.fn().mockResolvedValue(true),
          toggleParticipantBanned
        },
        appProfileManager: {
          getChannelParticipant: getParticipant,
          getChannelParticipants: getParticipants
        }
      },
      middlewareHelper: {
        get: () => () => true
      },
      payload: {communityId},
      slider: {}
    };
  });

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    document.body.replaceChildren();
  });

  async function renderTab() {
    dispose = render(() => <RemovedUsers />, container);
    await mocks.collected;
  }

  it('uses the standard selector with server search and pagination', async() => {
    const bannedParticipant = makeBannedParticipant(participantId);
    getParticipants.mockResolvedValue({
      _: 'channels.channelParticipants',
      count: 1,
      participants: [bannedParticipant],
      chats: [],
      users: []
    });
    await renderTab();

    expect(mocks.selector.scrollable.container.children[0].classList.contains(
      'sidebar-left-section-container'
    )).toBe(true);
    expect(mocks.selector.scrollable.container.children[1])
    .toBe(mocks.selector.heightContainer);
    expect(mocks.participantSelectorOptions).toBeUndefined();
    expect(mocks.tabSelectorOptions).toMatchObject({
      channelParticipantsUpdatePeerId: communityId.toPeerId(true),
      peerType: ['custom']
    });
    expect(mocks.tabSelectorOptions.peerId).toBeUndefined();
    await expect(mocks.tabSelectorOptions.getMoreCustom(
      'alice',
      () => true
    )).resolves.toEqual({
      result: [participantId],
      isEnd: true
    });
    expect(getParticipants).toHaveBeenCalledWith({
      id: communityId,
      filter: {
        _: 'channelParticipantsKicked',
        q: 'alice'
      },
      offset: 0,
      limit: 50
    });
    expect(mocks.selector.participants.get(participantId))
    .toBe(bannedParticipant);
    expect(
      mocks.tabSelectorOptions.channelParticipantsUpdateFilter(
        bannedParticipant
      )
    ).toBe(true);
    expect(
      mocks.tabSelectorOptions.channelParticipantsUpdateFilter({
        _: 'channelParticipant',
        user_id: participantId.toUserId(),
        date: 1
      })
    ).toBe(false);
  });

  it('uses a single-select contact picker and syncs a new ban', async() => {
    const bannedParticipant = makeBannedParticipant(participantId);
    getParticipant
    .mockRejectedValueOnce({type: 'COMMUNITY_ID_INVALID'})
    .mockResolvedValueOnce(bannedParticipant);
    await renderTab();

    (mocks.tab.content as HTMLElement).querySelector<HTMLButtonElement>(
      '.btn-corner'
    )!.click();
    expect(mocks.popupOptions.peerType).toEqual(['custom']);
    expect(mocks.popupOptions.multiSelect).toBeUndefined();
    await expect(mocks.popupOptions.getMoreCustom(
      'alice',
      () => true
    )).resolves.toEqual({
      result: [participantId],
      isEnd: true
    });
    expect(getParticipantCandidates).toHaveBeenCalledWith({
      communityId,
      query: 'alice',
      offset: {contacts: 0, recent: 0},
      limit: 50,
      kind: 'ban'
    });

    await mocks.popupOptions.onSelect([{peerId: participantId}]);

    expect(getParticipantJoinedChats).not.toHaveBeenCalled();
    expect(mocks.confirmationPopup).not.toHaveBeenCalled();
    expect(toggleParticipantBanned).toHaveBeenCalledWith({
      communityId,
      participantId
    });
    expect(mocks.selector.participants.get(participantId))
    .toBe(bannedParticipant);
    expect(mocks.selector.renderResultsFunc).toHaveBeenCalledWith(
      [participantId],
      false
    );
  });

  it('rejects a creator or non-editable administrator before banning', async() => {
    getParticipant.mockResolvedValue({
      _: 'channelParticipantAdmin',
      pFlags: {},
      user_id: participantId.toUserId(),
      promoted_by: 2 as UserId,
      date: 1,
      admin_rights: {_: 'chatAdminRights', pFlags: {}}
    });
    await renderTab();
    (mocks.tab.content as HTMLElement).querySelector<HTMLButtonElement>(
      '.btn-corner'
    )!.click();

    await mocks.popupOptions.onSelect([{peerId: participantId}]);

    expect(mocks.toastNew).toHaveBeenCalledWith({
      langPackKey: 'AddBannedErrorAdmin'
    });
    expect(getParticipantJoinedChats).not.toHaveBeenCalled();
    expect(toggleParticipantBanned).not.toHaveBeenCalled();
  });

  it('unbans through the standard participant context menu adapter', async() => {
    const participant = makeBannedParticipant(participantId);
    mocks.selector.participants.set(participantId, participant);
    await mocks.selector.renderResultsFunc([participantId]);
    await renderTab();

    await mocks.contextMenuOptions.bannedParticipantAdapter.unban(
      participantId,
      participant
    );

    expect(toggleParticipantBanned).toHaveBeenCalledWith({
      communityId,
      participantId,
      unban: true
    });
    expect(mocks.selector.participants.has(participantId)).toBe(false);
    expect(mocks.selector.deletePeerId).toHaveBeenCalledWith(participantId);
  });

  it('goes on from the last one still removed after some of those shown are let back in', async() => {
    let removed = Array.from({length: 60}, (_, i) => (i + 1).toPeerId(false));
    getParticipants.mockImplementation(async({offset, limit}: {offset: number, limit: number}) => ({
      _: 'channels.channelParticipants',
      count: removed.length,
      participants: removed.slice(offset, offset + limit).map(makeBannedParticipant),
      chats: [],
      users: []
    }));
    toggleParticipantBanned.mockImplementation(async(options: {participantId: PeerId}) => {
      removed = removed.filter((peerId) => peerId !== options.participantId);
    });
    await renderTab();

    const everyone = removed;
    const loadMore = () => mocks.tabSelectorOptions.getMoreCustom('', () => true);
    await expect(loadMore()).resolves.toEqual({result: everyone.slice(0, 50), isEnd: false});
    for(const peerId of everyone.slice(0, 10)) {
      await mocks.contextMenuOptions.bannedParticipantAdapter.unban(peerId, mocks.selector.participants.get(peerId));
    }

    await expect(loadMore()).resolves.toEqual({result: everyone.slice(50), isEnd: true});
  });

  it('preserves the existing chat Removed Users path', async() => {
    mocks.tab.payload = {chatId};
    mocks.tab.managers.appChatsManager.getChat.mockResolvedValue({
      _: 'channel',
      pFlags: {creator: true},
      id: chatId,
      access_hash: '1',
      title: 'Chat',
      photo: {_: 'chatPhotoEmpty'},
      date: 1
    });
    mocks.tab.managers.appChatsManager.isBroadcast.mockResolvedValue(false);
    await renderTab();

    expect(mocks.tabSelectorOptions).toBeUndefined();
    expect(mocks.participantSelectorOptions).toMatchObject({
      peerId: chatId.toPeerId(true)
    });
    expect(mocks.contextMenuOptions.bannedParticipantAdapter).toBeUndefined();
  });

  it('does not finish initialization after the Solid root is disposed', async() => {
    let resolveRights!: (value: boolean) => void;
    mocks.tab.managers.appCommunitiesManager.hasRights.mockReturnValue(
      new Promise<boolean>((resolve) => {
        resolveRights = resolve;
      })
    );
    dispose = render(() => <RemovedUsers />, container);
    const collected = mocks.collected;

    dispose();
    dispose = undefined;
    resolveRights(true);
    await collected;

    expect(mocks.tabSelectorOptions).toBeUndefined();
    expect(mocks.tab.content.childElementCount).toBe(0);
    expect(mocks.tab.container.classList)
    .not.toContain('removed-users-container');
  });
});
