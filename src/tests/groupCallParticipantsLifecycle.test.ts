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
import rootScope from '@lib/rootScope';
import contextMenuController from '@helpers/contextMenuController';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';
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
    membersWithAccess: (payload: {current: PeerId[], previous: PeerId[], reassert?: boolean}) => void,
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

// * the menus a test opened, taken down after it whatever it came to: one left listening hears the next test's updates
const openedMenus: VoidFunction[] = [];

// * a participant's menu opened on their row (an invitation's, with `invites`), and the call's updates of them
async function openParticipantMenu({getParticipantByPeerId, videoGrid, invites, peerId = 1}: {
  getParticipantByPeerId?: Parameters<typeof makeInstance>[0],
  videoGrid?: object,
  invites?: GroupCallPendingInvite[],
  peerId?: number
} = {}) {
  const instance = makeInstance(getParticipantByPeerId);
  if(invites) instance.getPendingInvites.mockReturnValue(invites);
  const managers = makeManagers();
  const listenerSetter = new ListenerSetter();
  const {container, row} = makeContextTarget(peerId);
  const menu = new GroupCallParticipantContextMenu({
    listenerSetter,
    onContextElement: container,
    managers,
    instance: instance as any,
    videoGrid: videoGrid as any
  });

  const close = () => {
    menu.destroy();
    listenerSetter.removeAll();
  };
  openedMenus.push(close);

  // * on their row, or on what else carries their peer id (a video tile)
  const open = (target: HTMLElement = row) => {
    const event = new MouseEvent('contextmenu', {bubbles: true});
    Object.defineProperty(event, 'target', {value: target});
    return mocks.contextCallback(event);
  };
  await open();

  return {
    instance,
    menu,
    managers,
    open,
    // * taken down before the test ends (it is anyway after it)
    close,
    // * rootScope is an EventTarget here: the listener takes the event itself for the payload. The menu looks at an
    // * update once it has read the rights again
    update: async(fields: object) => {
      (rootScope as unknown as EventTarget).dispatchEvent(Object.assign(new Event('group_call_participant'), {
        groupCallId: instance.id,
        participant: {...participant(1), ...fields}
      }));
      await pause(0);
    }
  };
}

afterEach(() => {
  openedMenus.splice(0).forEach((close) => close());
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
    const {instance} = await openParticipantMenu();
    expect(mocks.contextOpen).toHaveBeenCalledTimes(1);

    instance.dispatchEvent('membersWithAccess', {
      current: [1 as PeerId],
      previous: [] as PeerId[]
    });

    expect(mocks.contextClose).toHaveBeenCalledTimes(1);
    expect(mocks.currentMenu).toBeUndefined();
  });

  describe('an update of the participant whose menu is open', () => {
    it('leaves the menu open when none of its items change', async() => {
      const {update} = await openParticipantMenu();
      // * as a roster poll saves the row again, a speaker's activity, and a hand raised by someone else: the menu has
      // * nothing to show of that
      await update({});
      await update({date: 2, active_date: 3, volume: 5000});
      await update({raise_hand_rating: '1'});

      expect(mocks.contextClose).not.toHaveBeenCalled();
      expect(mocks.currentMenu).toBeDefined();
    });

    it.each([
      ['muted by an admin', {pFlags: {muted: true}}],
      ['muted for me', {pFlags: {can_self_unmute: true, muted_by_you: true}}],
      ['gone', {pFlags: {left: true}}]
    ])('closes it when they are %s', async(_, fields) => {
      const {update} = await openParticipantMenu();
      await update(fields);

      expect(mocks.contextClose).toHaveBeenCalledTimes(1);
      expect(mocks.currentMenu).toBeUndefined();
    });

    it('closes it when what one may do to them changed meanwhile', async() => {
      const {managers, update} = await openParticipantMenu();
      // * no longer an admin of the call's chat
      managers.appChatsManager.hasRights.mockResolvedValue(false);
      await update({});

      expect(mocks.contextClose).toHaveBeenCalledTimes(1);
    });

    it('asks nothing once the menu has gone', async() => {
      const {managers, update} = await openParticipantMenu();
      contextMenuController.close();
      managers.appChatsManager.hasRights.mockClear();
      await update({});

      expect(managers.appChatsManager.hasRights).not.toHaveBeenCalled();
    });

    it('keeps a menu up whose older opening, given up, settles after it', async() => {
      const older = deferred<ReturnType<typeof participant>>();
      const {open, update} = await openParticipantMenu({
        getParticipantByPeerId: vi.fn()
        .mockResolvedValueOnce(participant(1))
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce(participant(1))
      });
      contextMenuController.close();

      const givenUp = open();
      await open();
      older.resolve(participant(1));
      await givenUp;
      await update({});

      expect(mocks.contextOpen).toHaveBeenCalledTimes(2);
      expect(mocks.contextClose).toHaveBeenCalledTimes(1);
      expect(mocks.currentMenu).toBeDefined();
    });

    it('closes it when a tile of theirs comes, though after the menu heard of it', async() => {
      const tiles = new Map<string, object>();
      const {update} = await openParticipantMenu({
        videoGrid: {count: 2, pinnedTile: undefined, getPeerTiles: () => tiles}
      });
      // * as the video grid makes the screen's tile in its own listener, once its track is there
      const makeTile = () => tiles.set('presentation', {});
      (rootScope as unknown as EventTarget).addEventListener('group_call_participant', makeTile);
      await update({presentation: {_: 'groupCallParticipantVideo', endpoint: 'e', source_groups: []}});
      (rootScope as unknown as EventTarget).removeEventListener('group_call_participant', makeTile);

      expect(mocks.contextClose).toHaveBeenCalledTimes(1);
    });

    it('closes one opened on their video tile once the tile goes, they staying in the call', async() => {
      const tile = document.createElement('div');
      tile.classList.add('group-call-video-tile');
      tile.dataset.peerId = '1';
      // * the call's only video: a lone tile has nothing to pin, so the items do not change as it goes
      const tiles = new Map<string, object>([['video', {element: tile}]]);
      const {open, update} = await openParticipantMenu({
        videoGrid: {count: 1, pinnedTile: undefined, getPeerTiles: () => tiles}
      });
      contextMenuController.close();
      await open(tile);
      mocks.contextClose.mockClear();

      // * their camera turned off: the video grid takes the tile away in its own listener
      const takeTile = () => tiles.delete('video');
      (rootScope as unknown as EventTarget).addEventListener('group_call_participant', takeTile);
      await update({});
      (rootScope as unknown as EventTarget).removeEventListener('group_call_participant', takeTile);

      expect(mocks.contextClose).toHaveBeenCalledTimes(1);
      expect(mocks.currentMenu).toBeUndefined();
    });

    it('lets their pinned camera go from Unpin Video though the other videos have gone meanwhile', async() => {
      const camera = {source: 'camera'};
      const tiles = new Map<string, object>([['video', camera]]);
      const videoGrid = {count: 2, pinnedTile: camera as object, getPeerTiles: () => tiles};
      const {instance, menu} = await openParticipantMenu({videoGrid});
      const unpinAll = vi.fn();
      Object.assign(instance, {pinSource: vi.fn(), unpinAll});
      // * someone else's camera turned off: theirs is the only video left, still pinned, the menu still up
      videoGrid.count = 1;
      (menu as any).buttons.find((button: {text: string}) => button.text === 'VoiceChat.UnpinVideo').onClick();

      expect(unpinAll).toHaveBeenCalledTimes(1);
    });

    it('does not pin their camera from Unpin Video once their screen has taken the pin', async() => {
      const camera = {source: 'camera'};
      const screen = {source: 'screen'};
      const tiles = new Map<string, object>([['video', camera]]);
      const videoGrid = {count: 2, pinnedTile: camera as object, getPeerTiles: () => tiles};
      const {instance, menu} = await openParticipantMenu({videoGrid});
      const pinSource = vi.fn();
      const unpinAll = vi.fn();
      Object.assign(instance, {pinSource, unpinAll});
      // * the screen they began sharing, pinned over the camera while the menu is still up
      tiles.set('presentation', screen);
      videoGrid.pinnedTile = screen;
      (menu as any).buttons.find((button: {text: string}) => button.text === 'VoiceChat.UnpinVideo').onClick();

      expect(pinSource).not.toHaveBeenCalled();
      expect(unpinAll).not.toHaveBeenCalled();
    });

    it('drops a menu opened again for them while it reads them, whatever an older reading said', async() => {
      const reading = deferred<ReturnType<typeof participant>>();
      const {open, update} = await openParticipantMenu({
        getParticipantByPeerId: vi.fn().mockResolvedValueOnce(participant(1)).mockReturnValueOnce(reading.promise)
      });
      contextMenuController.close();

      const reopened = open();
      // * the same as the first reading: compared with it, nothing would have changed
      await update({});
      reading.resolve({...participant(1), pFlags: {muted: true}});
      await reopened;

      expect(mocks.contextOpen).toHaveBeenCalledTimes(1);
    });
  });

  // Reading a row crosses to the worker, and the rows of a roster come in one at a time: a change of
  // who has access re-reads the peers it moves, a roster poll's repair re-reads them all.
  it('re-reads only the rows a change of the has-access set moves', async() => {
    const getParticipantRow = vi.fn().mockResolvedValue(undefined);
    const instance = makeInstance(getParticipantRow);
    const listenerSetter = new ListenerSetter();
    const element = new GroupCallParticipantsElement({
      appendTo: document.createElement('div'),
      instance: instance as any,
      listenerSetter,
      managers: makeManagers()
    });
    await vi.waitFor(() => expect(getParticipantRow).toHaveBeenCalled());
    getParticipantRow.mockClear();

    instance.dispatchEvent('membersWithAccess', {current: [2, 3] as PeerId[], previous: [2, 3, 4] as PeerId[], reassert: false});
    instance.dispatchEvent('membersWithAccess', {current: [2, 3, 5] as PeerId[], previous: [2, 3] as PeerId[], reassert: false});
    expect(getParticipantRow.mock.calls.map(([peerId]) => peerId)).toEqual([4, 5]);

    getParticipantRow.mockClear();
    instance.dispatchEvent('membersWithAccess', {current: [2, 3, 5] as PeerId[], previous: [2, 3, 5] as PeerId[], reassert: true});
    expect(getParticipantRow.mock.calls.map(([peerId]) => peerId)).toEqual([2, 3, 5]);

    element.destroy();
    listenerSetter.removeAll();
  });

  // selfPeerId is 1 (makeInstance). In a conference our row is ours to keep: a `left` row about our peer
  // asks the instance again (getParticipantRow), anyone else's `left` takes their row off.
  it('keeps our own row on a conference\'s list when a `left` row names our peer', async() => {
    const ownRow = {...participant(1), pFlags: {self: true, can_self_unmute: true}};
    const listenerSetter = new ListenerSetter();
    const make = (isConference: boolean) => {
      const getParticipantRow = vi.fn().mockResolvedValue(ownRow);
      const element = new GroupCallParticipantsElement({
        appendTo: document.createElement('div'),
        instance: Object.assign(makeInstance(getParticipantRow), {isConference}) as any,
        listenerSetter,
        managers: makeManagers()
      });
      return {element, getParticipantRow, list: mocks.lists[mocks.lists.length - 1]};
    };
    const left = (userId: number) => ({...participant(userId), pFlags: {left: true}});

    const conference = make(true);
    await vi.waitFor(() => expect(conference.list.add).toHaveBeenCalledWith(1));
    conference.list.has.mockReturnValue(true);
    conference.getParticipantRow.mockClear();

    (conference.element as any).updateParticipant(left(1));
    await vi.waitFor(() => expect(conference.list.update).toHaveBeenCalledWith(1));
    expect(conference.getParticipantRow).toHaveBeenCalledWith(1);
    expect(conference.list.delete).not.toHaveBeenCalled();

    (conference.element as any).updateParticipant(left(2));
    expect(conference.list.delete).toHaveBeenCalledWith(2);

    const videoChat = make(false);
    await vi.waitFor(() => expect(videoChat.list.add).toHaveBeenCalledWith(1));
    videoChat.list.has.mockReturnValue(true);
    (videoChat.element as any).updateParticipant(left(1));
    expect(videoChat.list.delete).toHaveBeenCalledWith(1);

    conference.element.destroy();
    videoChat.element.destroy();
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
    const openMenuOn = (invites: GroupCallPendingInvite[], peerId = 5) => openParticipantMenu({invites, peerId});

    it('offers the profile and a message, and nothing that acts on a participant', async() => {
      const {instance} = await openMenuOn([{peerId: 5 as PeerId, calling: false, canStopCalling: false, canDiscard: false}]);

      expect(instance.getParticipantByPeerId).not.toHaveBeenCalled();
      expect(mocks.menuTexts[0]).toEqual(['VoiceChat.OpenProfile', 'SendMessage']);
    });

    it('offers a conference\'s Stop calling and Discard invite first, as the invitation allows', async() => {
      const calling = await openMenuOn([{peerId: 5 as PeerId, calling: true, canStopCalling: true, canDiscard: true}]);
      expect(mocks.menuTexts[0]).toEqual(['VoiceChat.StopCalling', 'VoiceChat.DiscardInvite', 'VoiceChat.OpenProfile', 'SendMessage']);
      calling.close();

      await openMenuOn([{peerId: 5 as PeerId, calling: false, canStopCalling: false, canDiscard: true}]);
      expect(mocks.menuTexts[1]).toEqual(['VoiceChat.DiscardInvite', 'VoiceChat.OpenProfile', 'SendMessage']);
    });

    it('closes once the invitation it is for is gone', async() => {
      const {instance} = await openMenuOn([{peerId: 5 as PeerId, calling: true, canStopCalling: true, canDiscard: true}]);
      expect(mocks.contextOpen).toHaveBeenCalledTimes(1);

      instance.getPendingInvites.mockReturnValue([]);
      instance.dispatchEvent('pendingInvites');
      expect(mocks.contextClose).toHaveBeenCalled();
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
