// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, test, vi} from 'vitest';
import {createRoot, createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';

const mocks = vi.hoisted(() => {
  type Listener = (...args: any[]) => void;

  class Emitter {
    private listeners = new Map<string, Set<Listener>>();

    public addEventListener(name: string, listener: Listener) {
      (this.listeners.get(name) || this.createListeners(name)).add(listener);
    }

    public removeEventListener(name: string, listener: Listener) {
      this.listeners.get(name)?.delete(listener);
    }

    public dispatchEvent(name: string, ...args: any[]) {
      for(const listener of [...(this.listeners.get(name) || [])]) listener(...args);
    }

    public clear() {
      this.listeners.clear();
    }

    private createListeners(name: string) {
      const listeners = new Set<Listener>();
      this.listeners.set(name, listeners);
      return listeners;
    }
  }

  class GroupCallInstance extends Emitter {
    public id = 'call';
    public chatId = 0;
    public state = 1;
    public isMuted = true;
    public participant = {pFlags: {can_self_unmute: true, muted: true}};
    public participants = Promise.resolve(new Map<PeerId, unknown>());
  }

  class CallInstance extends Emitter {}
  class RtmpCallInstance extends Emitter {}

  class DescriptionWidget {
    public update() {}
    public detach() {}
  }

  const getGroupCallPreview = vi.fn<(...args: any[]) => Promise<any>>();
  const callsController = new Emitter();
  const groupCallsController = new Emitter() as Emitter & {groupCall?: GroupCallInstance};
  const rootScope = Object.assign(new Emitter(), {
    managers: {appGroupCallsManager: {getGroupCallPreview: (...args: any[]) => getGroupCallPreview(...args)}}
  });
  const rtmpCallsController = new Emitter();

  return {
    CallInstance,
    DescriptionWidget,
    GroupCallInstance,
    GROUP_CALL_POPUP_KIND: Symbol('group-call-popup'),
    RtmpCallInstance,
    callsController,
    groupCallsController,
    getGroupCallPreview,
    plate: undefined as {
      container: HTMLElement,
      setHidden: ReturnType<typeof vi.fn>,
      destroy: ReturnType<typeof vi.fn>
    } | undefined,
    plateRender: undefined as undefined | ((args: {setHidden: (hidden: boolean) => void}) => any),
    rootScope,
    rtmpCallsController,
    showGroupCallPopup: vi.fn(),
    popups: [] as unknown[],
    setTransition: vi.fn(),
    transitionTimeout: undefined as ReturnType<typeof setTimeout> | undefined
  };
});

vi.mock('@components/chat/topbarPlate', () => ({
  default: {ActionButton: (): any => null},
  createTopbarPlate: (options: {initiallyHidden?: boolean, render?: typeof mocks.plateRender}) => {
    mocks.plateRender = options.render;
    const container = document.createElement('div');
    let hidden = options.initiallyHidden ?? true;
    const syncHidden = () => container.classList.toggle('hide', hidden);
    const setHidden = vi.fn((next: boolean) => {
      hidden = next;
      syncHidden();
    });
    syncHidden();

    return mocks.plate = {
      container,
      setHidden,
      destroy: vi.fn()
    };
  }
}));

vi.mock('@components/singleTransition', () => ({
  default: (options: {
    element: HTMLElement,
    className: string,
    forwards: boolean,
    duration: number,
    onTransitionEnd?: () => void
  }) => {
    mocks.setTransition(options);
    if(mocks.transitionTimeout !== undefined) clearTimeout(mocks.transitionTimeout);
    options.element.classList.toggle('forwards', options.forwards);
    if(options.forwards) {
      options.element.classList.add(options.className);
      mocks.transitionTimeout = setTimeout(() => {
        mocks.transitionTimeout = undefined;
      }, options.duration);
      return;
    }

    mocks.transitionTimeout = setTimeout(() => {
      mocks.transitionTimeout = undefined;
      options.element.classList.remove(options.className);
      options.onTransitionEnd?.();
    }, options.duration);
  }
}));

vi.mock('@lib/calls/callsController', () => ({default: mocks.callsController}));
vi.mock('@lib/calls/groupCallsController', () => ({default: mocks.groupCallsController}));
vi.mock('@lib/calls/rtmpCallsController', () => ({
  default: mocks.rtmpCallsController,
  RtmpCallInstance: mocks.RtmpCallInstance
}));
vi.mock('@lib/calls/groupCallInstance', () => ({default: mocks.GroupCallInstance}));
vi.mock('@lib/calls/callInstance', () => ({default: mocks.CallInstance}));
vi.mock('@lib/rootScope', () => ({default: mocks.rootScope}));

vi.mock('@components/groupCall/title', () => ({default: mocks.DescriptionWidget}));
vi.mock('@components/groupCall/description', () => ({default: mocks.DescriptionWidget}));
vi.mock('@components/call/description', () => ({default: mocks.DescriptionWidget}));
vi.mock('@components/rtmp/description', () => ({default: mocks.DescriptionWidget}));
vi.mock('@components/peerTitle', () => ({
  default: class PeerTitle {
    public element = document.createElement('span');
  }
}));
vi.mock('@components/groupCall', () => ({
  default: mocks.showGroupCallPopup
}));
vi.mock('@components/groupCall/popupKind', () => ({
  isGroupCallPopupShown: () => mocks.popups.includes(mocks.GROUP_CALL_POPUP_KIND)
}));
vi.mock('@components/call', () => ({default: vi.fn()}));
vi.mock('@components/mediaViewer/rtmp', () => ({
  AppMediaViewerRtmp: {closeActivePip: vi.fn()}
}));
vi.mock('@components/buttonTsx', () => {
  const Button = Object.assign((): null => null, {Icon: (): null => null});
  return {default: Button};
});
vi.mock('@components/iconTsx', () => ({IconTsx: (): null => null}));
vi.mock('@components/stackedAvatars', () => ({StackedAvatarsTsx: (): null => null}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));
vi.mock('@components/groupCall/microphoneControl', () => ({
  getMicrophoneControlAccessibility: () => ({disabled: false, label: 'VoipUnmute'}),
  performMicrophoneControlAction: vi.fn()
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invoke: vi.fn(), updateTabState: vi.fn()}}));
vi.mock('@helpers/dom/replaceContent', () => ({default: vi.fn()}));
vi.mock('@stores/peers', () => ({
  useChat: () => (): any => ({_: 'channel', pFlags: {call_active: true, call_not_empty: true}})
}));
vi.mock('@stores/fullPeers', () => ({
  useFullPeer: () => (): any => ({_: 'channelFull', call: {_: 'inputGroupCall', id: '7', access_hash: '1'}})
}));
vi.mock('@components/groupCall/hooks', () => ({useCurrentGroupCall: () => (): any => undefined}));
vi.mock('@components/chat/topbarGroupCall/topbarGroupCall', async() => {
  const {createRenderEffect} = await import('solid-js');
  return {
    TopbarGroupCall: (props: {title: string}) => {
      const element = document.createElement('div');
      element.className = 'group-call-plate';
      createRenderEffect(() => element.textContent = props.title);
      return element;
    }
  };
});
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));

import createTopbarCall from '@components/topbarCall';
import createChatGroupCallPlate from '@components/chat/topbarGroupCall/container';
import apiManagerProxy from '@lib/apiManagerProxy';
import CALL_STATE from '@lib/calls/callState';

describe('topbar call visibility lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.className = '';
    mocks.callsController.clear();
    mocks.groupCallsController.clear();
    mocks.groupCallsController.groupCall = undefined;
    mocks.rootScope.clear();
    mocks.rtmpCallsController.clear();
    mocks.showGroupCallPopup.mockClear();
    mocks.popups.length = 0;
    mocks.setTransition.mockClear();
    mocks.transitionTimeout = undefined;
    mocks.plate = undefined;
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.className = '';
  });

  it('slides in and out with the body class instead of hiding the plate', () => {
    const controller = createTopbarCall({} as any);
    const plate = mocks.plate!;
    const first = new mocks.GroupCallInstance();

    expect(plate.container.classList).not.toContain('hide');

    mocks.groupCallsController.groupCall = first;
    mocks.groupCallsController.dispatchEvent('instance', first);
    expect(document.body.classList).toContain('is-calling');
    expect(document.body.classList).toContain('forwards');

    first.state = GROUP_CALL_STATE.CLOSED;
    first.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
    expect(document.body.classList).toContain('is-calling');
    vi.advanceTimersByTime(249);
    expect(document.body.classList).toContain('is-calling');

    vi.advanceTimersByTime(1);
    expect(document.body.classList).not.toContain('is-calling');
    expect(plate.setHidden).not.toHaveBeenCalled();

    const second = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = second;
    mocks.groupCallsController.dispatchEvent('instance', second);
    expect(document.body.classList).toContain('is-calling');
    expect(plate.container.classList).not.toContain('hide');

    controller.destroy();
  });

  it('reopens an active group-call popup after an automatic recovery', () => {
    const controller = createTopbarCall({} as any);
    const first = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = first;
    mocks.groupCallsController.dispatchEvent('instance', first);
    mocks.popups.push(mocks.GROUP_CALL_POPUP_KIND);

    first.state = GROUP_CALL_STATE.CLOSED;
    first.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
    mocks.popups.length = 0;

    const replacement = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = replacement;
    mocks.groupCallsController.dispatchEvent('instance', replacement, true);

    expect(mocks.showGroupCallPopup).toHaveBeenCalledTimes(1);
    controller.destroy();
  });

  it('does not let an interrupted exit hide a fast replacement', () => {
    const controller = createTopbarCall({} as any);
    const first = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = first;
    mocks.groupCallsController.dispatchEvent('instance', first);

    first.state = GROUP_CALL_STATE.CLOSED;
    first.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
    vi.advanceTimersByTime(100);

    const replacement = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = replacement;
    mocks.groupCallsController.dispatchEvent('instance', replacement, true);
    vi.advanceTimersByTime(250);

    expect(document.body.classList).toContain('is-calling');
    expect(mocks.plate!.container.classList).not.toContain('hide');
    controller.destroy();
  });

  it.each([true, false])('interrupts playback once when dialing or answering (outgoing %s)', (isOutgoing) => {
    const updates = vi.mocked(apiManagerProxy.updateTabState).mockClear();
    const controller = createTopbarCall({} as any);
    const call = Object.assign(new mocks.CallInstance(), {
      connectionState: isOutgoing ? CALL_STATE.REQUESTING : CALL_STATE.PENDING,
      isOutgoing,
      interlocutorUserId: {toPeerId: () => 5}
    });
    mocks.callsController.dispatchEvent('instance', {instance: call});
    expect(updates).toHaveBeenCalledTimes(isOutgoing ? 1 : 0);
    for(const state of [CALL_STATE.EXCHANGING_KEYS, CALL_STATE.CONNECTED, CALL_STATE.CLOSING, CALL_STATE.CLOSED]) {
      call.connectionState = state;
      call.dispatchEvent('state', state);
    }
    expect(updates.mock.calls).toEqual([['inCall', true], ['inCall', false]]);
    controller.destroy();
  });

  it('holds the auto-lock while a call is on the plate and lets it go once the last one has ended, a 1-on-1 moved into a conference too', () => {
    const updates = vi.mocked(apiManagerProxy.updateTabState).mockClear();
    const activities = new Set<string>();
    vi.mocked(apiManagerProxy.invoke).mockImplementation(((name: string, {activity, active}: {activity: string, active: boolean}) => {
      if(name === 'toggleUninteruptableActivity') {
        active ? activities.add(activity) : activities.delete(activity);
      }
    }) as any);
    const controller = createTopbarCall({} as any);
    const call = Object.assign(new mocks.CallInstance(), {
      connectionState: CALL_STATE.CONNECTED,
      isMuted: true,
      interlocutorUserId: {toPeerId: () => 5}
    });

    mocks.callsController.dispatchEvent('instance', {instance: call});
    expect(activities.size).toBe(1);

    mocks.callsController.dispatchEvent('conferenceMigration', {instance: call, state: 'started'});
    call.connectionState = CALL_STATE.CLOSED;
    call.dispatchEvent('state', CALL_STATE.CLOSED);
    const conference = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = conference;
    mocks.groupCallsController.dispatchEvent('instance', conference);
    mocks.callsController.dispatchEvent('conferenceMigration', {instance: call, state: 'completed'});
    expect(activities.size).toBe(1);

    conference.state = GROUP_CALL_STATE.CLOSED;
    conference.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
    expect([...activities]).toEqual([]);
    expect(updates.mock.calls).toEqual([['inCall', true], ['inCall', false]]);

    controller.destroy();
  });

  it('does not reopen a popup for an ordinary subsequent call', () => {
    const controller = createTopbarCall({} as any);
    const first = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = first;
    mocks.groupCallsController.dispatchEvent('instance', first);
    mocks.popups.push(mocks.GROUP_CALL_POPUP_KIND);

    first.state = GROUP_CALL_STATE.CLOSED;
    first.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
    mocks.popups.length = 0;

    const replacement = new mocks.GroupCallInstance();
    mocks.groupCallsController.groupCall = replacement;
    mocks.groupCallsController.dispatchEvent('instance', replacement);

    expect(mocks.showGroupCallPopup).not.toHaveBeenCalled();
    controller.destroy();
  });
});

describe('the video chat bar of a chat', () => {
  const CHAT_ID = 5 as ChatId;
  const PEER_ID = CHAT_ID.toPeerId(true);
  const call = (participants: number): any => ({
    call: {_: 'groupCall', pFlags: {}, id: '7', participants_count: participants, title: 'Chat'},
    peerIds: []
  });
  const update = () => mocks.rootScope.dispatchEvent('group_call_update', {id: '7'});
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  const disposers: VoidFunction[] = [];
  afterEach(() => {
    disposers.splice(0).forEach((dispose) => dispose());
    mocks.rootScope.clear();
    mocks.getGroupCallPreview.mockReset();
  });

  test('comes back after the first request for the call failed', async() => {
    mocks.getGroupCallPreview.mockRejectedValueOnce(new Error('GROUPCALL_INVALID'));
    const hidden = createRoot(() => createSignal(true));
    const container = document.createElement('div');
    createChatGroupCallPlate({setFloating: () => {}} as any, {type: 'chat'} as any, {} as any).setPeerId(PEER_ID);
    disposers.push(render(() => mocks.plateRender!({setHidden: hidden[1]}), container));

    await settle();
    expect(container.querySelector('.group-call-plate')).toBeNull();

    mocks.getGroupCallPreview.mockResolvedValueOnce(call(2));
    update();
    await settle();

    expect(container.querySelector('.group-call-plate')).not.toBeNull();
    expect(hidden[0]()).toBe(false);
  });

  test('stays while a later request for the call fails, and shows its news after', async() => {
    mocks.getGroupCallPreview.mockResolvedValueOnce(call(1));
    const hidden = createRoot(() => createSignal(true));
    const container = document.createElement('div');
    createChatGroupCallPlate({setFloating: () => {}} as any, {type: 'chat'} as any, {} as any).setPeerId(PEER_ID);
    disposers.push(render(() => mocks.plateRender!({setHidden: hidden[1]}), container));
    await settle();

    mocks.getGroupCallPreview.mockRejectedValueOnce(new Error('GROUPCALL_INVALID'));
    update();
    await settle();
    expect(container.querySelector('.group-call-plate')).not.toBeNull();

    mocks.getGroupCallPreview.mockResolvedValueOnce({...call(2), call: {...call(2).call, title: 'News'}});
    update();
    await settle();
    expect(container.querySelector('.group-call-plate')?.textContent).toBe('News');
  });
});
