import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import apiManagerProxy from '@lib/apiManagerProxy';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

/**
 * The input is laid out anew in place when what stands there changes (a channel joined, rights given or taken), and
 * the chat may go to another peer before that layout is ready. The old peer's layout is not put up over the new
 * one's, while the Send As control it was to replace still goes: nothing else takes that one away.
 */

const PEER_ID = (-100).toPeerId();

function prepareInput() {
  const managerOf = (answer: unknown) => new Proxy({}, {get: () => async() => answer});
  const managers = new Proxy({}, {
    get: (_target, key) => key === 'acknowledged' ?
      new Proxy({}, {get: () => managerOf({cached: true, result: undefined})}) :
      managerOf(undefined)
  });
  const shownSendAs = {destroy: vi.fn()};
  const chatInput = document.createElement('div');
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {
      peerId: PEER_ID,
      type: ChatType.Chat,
      noInput: true,
      canSend: async() => false,
      isPremiumRequiredToContact: async() => false,
      getAutoDeletePeriod: async() => ({cached: true, result: 0}),
      canManageAutoDelete: async() => false
    },
    managers,
    sendAs: shownSendAs,
    chatInput,
    getNeededFakeContainer: async(): Promise<HTMLElement> => undefined,
    filterAttachMenuButtons: () => {}
  }) as ChatInput;

  return {input, shownSendAs, chatInput};
}

beforeAll(() => {
  (apiManagerProxy as any).getAppConfig = async() => ({});
});

async function layOut(peerStillShown: boolean) {
  const {input, shownSendAs, chatInput} = prepareInput();
  let shown = true;
  const layout = await input.finishPeerChange({peerId: PEER_ID, middleware: () => shown});
  shown = peerStillShown;
  try {
    layout();
  } catch{
    // * the harness has nothing more of the input: a layout put up stops on it, past what is looked at here
  }

  return {
    // * a chat without an input hides it: the first thing a layout put up does
    laidOut: chatInput.classList.contains('hide'),
    sendAsReplaced: shownSendAs.destroy.mock.calls.length === 1
  };
}

test('a layout of a peer the chat has gone from puts nothing up, and lets go of the Send As control it replaces', async() => {
  expect(await layOut(false)).toEqual({laidOut: false, sendAsReplaced: true});
});

test('a layout of the peer still shown is put up', async() => {
  expect((await layOut(true)).laidOut).toBe(true);
});
