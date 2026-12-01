import {createRoot, createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';

/*
 * The bar of a chat's video chat reads the call's preview (the call and the faces on it) from the server. One
 * request that failed used to leave the bar broken for good: the error came back at every read of the preview,
 * through the bar's own computations, and the next update of the call could not bring it back.
 */

const CHAT_ID = 5 as ChatId;
const PEER_ID = CHAT_ID.toPeerId(true);

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  return {
    listeners,
    getGroupCallPreview: vi.fn<(...args: any[]) => Promise<any>>(),
    render: undefined as undefined | ((args: {setHidden: (hidden: boolean) => void}) => any)
  };
});

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {appGroupCallsManager: {getGroupCallPreview: (...args: any[]) => mocks.getGroupCallPreview(...args)}},
    addEventListener: (event: string, listener: (...args: any[]) => void) => {
      (mocks.listeners.get(event) || mocks.listeners.set(event, new Set()).get(event)).add(listener);
    },
    removeEventListener: (event: string, listener: (...args: any[]) => void) => mocks.listeners.get(event)?.delete(listener)
  }
}));
vi.mock('@stores/peers', () => ({
  useChat: () => (): any => ({_: 'channel', pFlags: {call_active: true, call_not_empty: true}})
}));
vi.mock('@stores/fullPeers', () => ({
  useFullPeer: () => (): any => ({_: 'channelFull', call: {_: 'inputGroupCall', id: '7', access_hash: '1'}})
}));
vi.mock('@components/groupCall/hooks', () => ({useCurrentGroupCall: () => (): any => undefined}));
vi.mock('@components/chat/topbarPlate', () => ({
  default: {ActionButton: (): any => null},
  createTopbarPlate: (options: {render: typeof mocks.render}): any => {
    mocks.render = options.render;
    return {};
  }
}));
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
vi.mock('@lib/langPack', () => ({i18n: () => document.createElement('span')}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));

import createChatGroupCallPlate from '@components/chat/topbarGroupCall/container';

const call = (participants: number): any => ({
  call: {_: 'groupCall', pFlags: {}, id: '7', participants_count: participants, title: 'Chat'},
  peerIds: []
});
const update = () => mocks.listeners.get('group_call_update')?.forEach((listener) => listener({id: '7'}));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const disposers: VoidFunction[] = [];
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  mocks.listeners.clear();
  mocks.getGroupCallPreview.mockReset();
});

describe('the video chat bar of a chat', () => {
  test('comes back after the first request for the call failed', async() => {
    mocks.getGroupCallPreview.mockRejectedValueOnce(new Error('GROUPCALL_INVALID'));
    const hidden = createRoot(() => createSignal(true));
    const container = document.createElement('div');
    createChatGroupCallPlate({setFloating: () => {}} as any, {type: 'chat'} as any, {} as any).setPeerId(PEER_ID);
    disposers.push(render(() => mocks.render({setHidden: hidden[1]}), container));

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
    disposers.push(render(() => mocks.render({setHidden: hidden[1]}), container));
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
