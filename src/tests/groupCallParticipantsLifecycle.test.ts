import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  buttonMenuGates: [] as Array<Promise<void>>,
  buttonMenuStarted: vi.fn(),
  contextCallback: undefined as ((event: Event) => Promise<void>) | undefined,
  contextClose: vi.fn(),
  contextOpen: vi.fn(),
  contextOnClose: undefined as (() => void) | undefined,
  currentMenu: undefined as HTMLElement | undefined,
  menuProbe: vi.fn(),
  menus: [] as HTMLElement[],
  menuTexts: [] as string[][],
  positionMenu: vi.fn(),
  scrollables: [] as Array<{container: HTMLElement, destroy: ReturnType<typeof vi.fn>}>,
  lists: [] as Array<{
    list: HTMLElement,
    add: ReturnType<typeof vi.fn>,
    delete: ReturnType<typeof vi.fn>,
    destroy: ReturnType<typeof vi.fn>,
    has: ReturnType<typeof vi.fn>,
    update: ReturnType<typeof vi.fn>,
    setPendingInvites: ReturnType<typeof vi.fn>
  }>,
  toastNew: vi.fn()
}));

vi.mock('@components/groupCall', () => ({
  default: vi.fn(),
  GROUP_CALL_POPUP_KIND: Symbol('group-call-popup')
}));

vi.mock('@helpers/appWindow', () => ({
  getAppWindow: () => window,
  getOverlayRoot: () => document.body,
  onAppWindowChange: () => {}
}));

vi.mock('@helpers/contextMenuController', () => ({
  default: {
    close: () => {
      mocks.contextClose();
      mocks.currentMenu?.classList.remove('active');
      mocks.currentMenu = undefined;
      const onClose = mocks.contextOnClose;
      mocks.contextOnClose = undefined;
      onClose?.();
    },
    openBtnMenu: (element: HTMLElement, onClose?: () => void) => {
      mocks.contextOpen(element);
      mocks.currentMenu = element;
      mocks.contextOnClose = onClose;
      element.classList.add('active');
    }
  }
}));

vi.mock('@helpers/dom/attachContextMenuListener', () => ({
  attachContextMenuListener: ({callback}: {callback: (event: Event) => Promise<void>}) => {
    mocks.contextCallback = callback;
  }
}));

vi.mock('@helpers/dom/fullScreen', () => ({
  addFullScreenListener: () => {},
  isFullScreen: () => false
}));

vi.mock('@helpers/positionMenu', () => ({default: mocks.positionMenu}));

vi.mock('@components/buttonMenu', () => ({
  default: async({buttons, listenerSetter}: {
    buttons: Array<{element?: HTMLElement, text?: string}>,
    listenerSetter: ListenerSetter
  }) => {
    mocks.buttonMenuStarted();
    mocks.menuTexts.push(buttons.map((button) => button.text));
    await mocks.buttonMenuGates.shift();
    const menu = document.createElement('div');
    menu.classList.add('btn-menu');
    buttons.forEach((button) => {
      const element = button.element = document.createElement('div');
      menu.append(element);
    });
    listenerSetter.add(menu)('menu-probe', mocks.menuProbe);
    mocks.menus.push(menu);
    return menu;
  }
}));

vi.mock('@components/confirmationPopup', () => ({default: () => Promise.resolve()}));
vi.mock('@components/peerTitle', () => ({
  default: class PeerTitleMock {
    public element = document.createElement('span');
  }
}));
vi.mock('@components/popups/indexTsx', () => ({
  default: {
    getPopups: (): any[] => []
  }
}));
vi.mock('@lib/appImManager', () => ({default: {setInnerPeer: vi.fn()}}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@appManagers/utils/peers/getPeerId', () => ({
  default: (peer: {user_id: number}) => peer.user_id as PeerId
}));
vi.mock('@lib/rootScope', () => ({default: new EventTarget()}));

vi.mock('@components/scrollable', () => ({
  default: class ScrollableMock {
    public container = document.createElement('div');
    public destroy = vi.fn();
    public onScrolledBottom: (() => void) | null;

    constructor() {
      mocks.scrollables.push(this);
    }

    public append(...elements: Node[]) {
      this.container.append(...elements);
    }

    public attachBorderListeners() {}

    public checkForTriggers() {}
  }
}));

vi.mock('@components/groupCall/participantsList', () => ({
  default: class GroupCallParticipantsListMock {
    public list = document.createElement('ul');
    public destroy = vi.fn();
    public add = vi.fn();
    public delete = vi.fn();
    public has = vi.fn().mockReturnValue(false);
    public update = vi.fn();
    public blockGlide = vi.fn().mockReturnValue(() => {});
    public setParticipant = vi.fn();
    public isPendingRow = vi.fn().mockReturnValue(false);
    public setPendingInvites = vi.fn().mockResolvedValue(undefined);

    constructor() {
      mocks.lists.push(this);
    }
  }
}));

import ListenerSetter from '@helpers/listenerSetter';
import type {GroupCallPendingInvite} from '@lib/calls/pendingInvites';
import EventListenerBase from '@helpers/eventListenerBase';
import GroupCallParticipantsElement, {
  GroupCallParticipantContextMenu
} from '@components/groupCall/participants';

const participant = (userId: number) => ({
  _: 'groupCallParticipant',
  date: 1,
  peer: {_: 'peerUser', user_id: userId},
  pFlags: {can_self_unmute: true},
  source: userId
}) as any;

function makeInstance(getParticipantByPeerId = vi.fn().mockResolvedValue(participant(1))) {
  return Object.assign(new EventListenerBase<{
    membersWithAccess: (payload: {current: PeerId[], previous: PeerId[]}) => void,
    pendingInvites: () => void
  }>(), {
    getPendingInvites: vi.fn((): GroupCallPendingInvite[] => []),
    stopCallingInvite: vi.fn().mockResolvedValue(undefined),
    discardInvite: vi.fn().mockResolvedValue(undefined),
    chatId: 10 as ChatId,
    id: 20,
    participants: Promise.resolve(new Map()),
    memberWithAccessPeerIds: [] as PeerId[],
    selfPeerId: 1 as PeerId,
    getParticipantByPeerId,
    getParticipantRow: getParticipantByPeerId,
    watchSpeaking: vi.fn(() => () => {}),
    isSpeaking: vi.fn(() => false),
    getAudioLevel: vi.fn((): number => undefined),
    isMemberWithAccess: vi.fn().mockReturnValue(false),
    editParticipant: vi.fn()
  });
}

function makeManagers() {
  return {
    appChatsManager: {
      hasRights: vi.fn().mockResolvedValue(true),
      isBroadcast: vi.fn().mockResolvedValue(false),
      kickFromChat: vi.fn()
    },
    appGroupCallsManager: {
      getGroupCallParticipants: vi.fn().mockResolvedValue({participants: [], isEnd: true})
    }
  } as any;
}

function makeContextTarget(peerId: number) {
  const container = document.createElement('ul');
  const row = document.createElement('li');
  row.classList.add('group-call-participant');
  row.dataset.peerId = String(peerId);
  container.append(row);
  return {container, row};
}

afterEach(() => {
  mocks.buttonMenuGates.length = 0;
  mocks.buttonMenuStarted.mockClear();
  mocks.contextCallback = undefined;
  mocks.contextClose.mockClear();
  mocks.contextOpen.mockClear();
  mocks.contextOnClose = undefined;
  mocks.currentMenu = undefined;
  mocks.menuProbe.mockClear();
  mocks.menus.length = 0;
  mocks.menuTexts.length = 0;
  mocks.positionMenu.mockClear();
  mocks.scrollables.length = 0;
  mocks.lists.length = 0;
  mocks.toastNew.mockClear();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('group call participant UI teardown', () => {
  it('invalidates pending context-menu work when destroyed', async() => {
    let resolveParticipant: (value: ReturnType<typeof participant>) => void;
    const pending = new Promise<ReturnType<typeof participant>>((resolve) => {
      resolveParticipant = resolve;
    });
    const instance = makeInstance(vi.fn().mockReturnValue(pending));
    const listenerSetter = new ListenerSetter();
    const {container, row} = makeContextTarget(1);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: container,
      managers: makeManagers(),
      instance: instance as any
    });

    const event = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(event, 'target', {value: row});
    const openPromise = mocks.contextCallback(event);
    menu.destroy();
    resolveParticipant(participant(1));
    await openPromise;

    expect(mocks.contextOpen).not.toHaveBeenCalled();
    expect(mocks.menus).toHaveLength(0);
    listenerSetter.removeAll();
  });

  it('lets only the latest async context-open publish a menu', async() => {
    let resolveFirst: (value: ReturnType<typeof participant>) => void;
    const first = new Promise<ReturnType<typeof participant>>((resolve) => {
      resolveFirst = resolve;
    });
    const getParticipant = vi.fn()
    .mockReturnValueOnce(first)
    .mockResolvedValueOnce(participant(2));
    const instance = makeInstance(getParticipant);
    const listenerSetter = new ListenerSetter();
    const firstTarget = makeContextTarget(1);
    const secondTarget = makeContextTarget(2);
    const root = document.createElement('div');
    root.append(firstTarget.container, secondTarget.container);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: root,
      managers: makeManagers(),
      instance: instance as any
    });

    const firstEvent = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(firstEvent, 'target', {value: firstTarget.row});
    const firstOpen = mocks.contextCallback(firstEvent);
    const secondEvent = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(secondEvent, 'target', {value: secondTarget.row});
    await mocks.contextCallback(secondEvent);
    resolveFirst(participant(1));
    await firstOpen;

    expect(mocks.contextOpen).toHaveBeenCalledTimes(1);
    expect(mocks.positionMenu).toHaveBeenCalledTimes(1);
    menu.destroy();
    expect(mocks.contextClose).toHaveBeenCalledTimes(1);
    expect(mocks.menus[0].isConnected).toBe(false);
    listenerSetter.removeAll();
  });

  it('does not let a stale menu creation remove the current menu listeners', async() => {
    let resolveFirstMenu: () => void;
    mocks.buttonMenuGates.push(new Promise<void>((resolve) => {
      resolveFirstMenu = resolve;
    }));

    const instance = makeInstance();
    const listenerSetter = new ListenerSetter();
    const firstTarget = makeContextTarget(1);
    const secondTarget = makeContextTarget(2);
    const root = document.createElement('div');
    root.append(firstTarget.container, secondTarget.container);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: root,
      managers: makeManagers(),
      instance: instance as any
    });

    const firstEvent = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(firstEvent, 'target', {value: firstTarget.row});
    const firstOpen = mocks.contextCallback(firstEvent);
    await vi.waitFor(() => expect(mocks.buttonMenuStarted).toHaveBeenCalledTimes(1));

    const secondEvent = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(secondEvent, 'target', {value: secondTarget.row});
    await mocks.contextCallback(secondEvent);
    expect(mocks.contextOpen).toHaveBeenCalledTimes(1);

    resolveFirstMenu();
    await firstOpen;
    mocks.currentMenu.dispatchEvent(new Event('menu-probe'));

    expect(mocks.menuProbe).toHaveBeenCalledTimes(1);
    menu.destroy();
    listenerSetter.removeAll();
  });

  it('destroys the scroll surface, the rows and context menu, and hosts the video tiles above the rows', () => {
    const listenerSetter = new ListenerSetter();
    const host = document.createElement('div');
    document.body.append(host);
    const videoList = document.createElement('div');
    const element = new GroupCallParticipantsElement({
      appendTo: host,
      instance: makeInstance() as any,
      listenerSetter,
      managers: makeManagers(),
      videoList
    });

    // the tiles belong to the video grid, which outlives nothing here: only their place is this list's
    expect(mocks.scrollables[0].container.firstElementChild).toBe(videoList);
    // the rows, in their section, under the tiles
    const section = videoList.nextElementSibling as HTMLElement;
    expect(section.classList.contains('group-call-participants-section')).toBe(true);
    expect(section.contains(mocks.lists[0].list)).toBe(true);

    element.destroy();
    element.destroy();

    expect(mocks.scrollables[0].destroy).toHaveBeenCalledTimes(1);
    expect(mocks.lists[0].destroy).toHaveBeenCalledTimes(1);
    expect(mocks.menus).toHaveLength(0);
    listenerSetter.removeAll();
  });

  it('closes participant actions when the target becomes chain-only', async() => {
    const instance = makeInstance();
    const listenerSetter = new ListenerSetter();
    const {container, row} = makeContextTarget(1);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: container,
      managers: makeManagers(),
      instance: instance as any
    });

    const event = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(event, 'target', {value: row});
    await mocks.contextCallback(event);
    expect(mocks.contextOpen).toHaveBeenCalledTimes(1);

    instance.dispatchEvent('membersWithAccess', {
      current: [1 as PeerId],
      previous: [] as PeerId[]
    });

    expect(mocks.contextClose).toHaveBeenCalledTimes(1);
    expect(mocks.currentMenu).toBeUndefined();
    menu.destroy();
    listenerSetter.removeAll();
  });

  it('handles initial participant loading and row mutations rejecting', async() => {
    const initialError = new Error('initial participants failed');
    const addError = new Error('participant add failed');
    const updateError = new Error('participant update failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const instance = makeInstance();
    instance.participants = Promise.reject(initialError);
    const listenerSetter = new ListenerSetter();
    const host = document.createElement('div');
    const element = new GroupCallParticipantsElement({
      appendTo: host,
      instance: instance as any,
      listenerSetter,
      managers: makeManagers()
    });
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('load group call participants failed', initialError);
    });

    const list = mocks.lists[0];
    list.add.mockRejectedValueOnce(addError);
    list.has.mockReturnValueOnce(false).mockReturnValueOnce(true);
    (element as any).updateParticipant(participant(1));
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('group call participant row add failed', addError);
    });
    expect(list.delete).toHaveBeenCalledWith(1, true);

    list.has.mockReturnValue(true);
    list.update.mockRejectedValueOnce(updateError);
    (element as any).updateParticipant(participant(1));
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('group call participant row update failed', updateError);
    });

    element.destroy();
    listenerSetter.removeAll();
  });

  it('reports a rejected participant mute without leaking the rejection', async() => {
    const error = new Error('mute failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const instance = makeInstance();
    instance.editParticipant.mockRejectedValue(error);
    const listenerSetter = new ListenerSetter();
    const {container} = makeContextTarget(1);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: container,
      managers: makeManagers(),
      instance: instance as any
    });
    (menu as any).participant = participant(1);

    await (menu as any).toggleParticipantMuted(true);

    expect(consoleError).toHaveBeenCalledWith('edit group call participant failed', error);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    menu.destroy();
    listenerSetter.removeAll();
  });

  it('observes a rejected confirmed participant removal', async() => {
    const error = new Error('kick failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const managers = makeManagers();
    managers.appChatsManager.kickFromChat.mockRejectedValue(error);
    const listenerSetter = new ListenerSetter();
    const {container} = makeContextTarget(1);
    const menu = new GroupCallParticipantContextMenu({
      listenerSetter,
      onContextElement: container,
      managers,
      instance: makeInstance() as any
    });
    Object.assign(menu as any, {targetPeerId: 1 as PeerId});

    (menu as any).buttons.find((button: {text: string}) => button.text === 'VoiceChat.RemovePeer').onClick();
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('remove group call participant failed', error);
    });

    expect(managers.appChatsManager.kickFromChat).toHaveBeenCalledWith(10, 1);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    menu.destroy();
    listenerSetter.removeAll();
  });

  it('observes a synchronous row refresh failure while the instance is live', async() => {
    const error = new Error('row refresh failed');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const listenerSetter = new ListenerSetter();
    const host = document.createElement('div');
    const element = new GroupCallParticipantsElement({
      appendTo: host,
      instance: makeInstance() as any,
      listenerSetter,
      managers: makeManagers()
    });
    mocks.lists[0].has.mockImplementationOnce(() => {
      throw error;
    });

    void (element as any).refreshRow(1 as PeerId);
    await vi.waitFor(() => {
      expect(consoleError).toHaveBeenCalledWith('refresh group call participant row failed', error);
    });

    element.destroy();
    listenerSetter.removeAll();
  });

  describe('an invitation\'s row', () => {
    const openMenuOn = async(invites: GroupCallPendingInvite[], peerId = 5) => {
      const instance = makeInstance();
      instance.getPendingInvites.mockReturnValue(invites);
      const listenerSetter = new ListenerSetter();
      const {container, row} = makeContextTarget(peerId);
      const menu = new GroupCallParticipantContextMenu({
        listenerSetter,
        onContextElement: container,
        managers: makeManagers(),
        instance: instance as any
      });
      const event = new MouseEvent('contextmenu', {bubbles: true});
      Object.defineProperty(event, 'target', {value: row});
      await mocks.contextCallback(event);
      return {instance, menu, listenerSetter};
    };

    it('offers the profile and a message, and nothing that acts on a participant', async() => {
      const {instance, menu, listenerSetter} = await openMenuOn([{peerId: 5 as PeerId, calling: false, canStopCalling: false, canDiscard: false}]);

      expect(instance.getParticipantByPeerId).not.toHaveBeenCalled();
      expect(mocks.menuTexts[0]).toEqual(['VoiceChat.OpenProfile', 'SendMessage']);
      menu.destroy();
      listenerSetter.removeAll();
    });

    it('offers a conference\'s Stop calling and Discard invite first, as the invitation allows', async() => {
      const calling = await openMenuOn([{peerId: 5 as PeerId, calling: true, canStopCalling: true, canDiscard: true}]);
      expect(mocks.menuTexts[0]).toEqual(['VoiceChat.StopCalling', 'VoiceChat.DiscardInvite', 'VoiceChat.OpenProfile', 'SendMessage']);
      calling.menu.destroy();
      calling.listenerSetter.removeAll();

      const invited = await openMenuOn([{peerId: 5 as PeerId, calling: false, canStopCalling: false, canDiscard: true}]);
      expect(mocks.menuTexts[1]).toEqual(['VoiceChat.DiscardInvite', 'VoiceChat.OpenProfile', 'SendMessage']);
      invited.menu.destroy();
      invited.listenerSetter.removeAll();
    });

    it('closes once the invitation it is for is gone', async() => {
      const {instance, menu, listenerSetter} = await openMenuOn([{peerId: 5 as PeerId, calling: true, canStopCalling: true, canDiscard: true}]);
      expect(mocks.contextOpen).toHaveBeenCalledTimes(1);

      instance.getPendingInvites.mockReturnValue([]);
      instance.dispatchEvent('pendingInvites');
      expect(mocks.contextClose).toHaveBeenCalled();
      menu.destroy();
      listenerSetter.removeAll();
    });
  });

  it('hands the instance\'s invitations to the list, and again when they change', async() => {
    const invites: GroupCallPendingInvite[] = [{peerId: 5 as PeerId, calling: true, canStopCalling: false, canDiscard: false}];
    const instance = makeInstance();
    instance.getPendingInvites.mockReturnValue(invites);
    const listenerSetter = new ListenerSetter();
    const element = new GroupCallParticipantsElement({
      appendTo: document.body,
      instance: instance as any,
      listenerSetter,
      managers: makeManagers()
    });
    const list = mocks.lists[0];
    await vi.waitFor(() => expect(list.setPendingInvites).toHaveBeenCalledWith(invites));

    const next: GroupCallPendingInvite[] = [];
    instance.getPendingInvites.mockReturnValue(next);
    instance.dispatchEvent('pendingInvites');
    expect(list.setPendingInvites).toHaveBeenLastCalledWith(next);
    element.destroy();
    listenerSetter.removeAll();
  });
});
