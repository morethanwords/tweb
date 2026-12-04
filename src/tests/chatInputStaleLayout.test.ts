import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import type ChatInput from '@components/chat/input';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {layoutChat, makeLayoutComposer} from '@/tests/helpers/composerLayout';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

/**
 * The input is laid out anew in place when what stands there changes (a channel joined, rights given or taken), and
 * the chat may go to another peer before that layout is ready. The old peer's layout is not put up over the new
 * one's, while the Send As control it was to replace still goes: nothing else takes that one away.
 */

const PEER_ID = (-100).toPeerId();

function prepareInput() {
  const managers = makeAnsweringManagers();
  const shownSendAs = {destroy: vi.fn()};
  const input = makeLayoutComposer({
    chat: layoutChat({peerId: PEER_ID, noInput: true, canSend: async() => false}),
    managers,
    sendAs: shownSendAs
  }) as ChatInput;

  return {input, shownSendAs, chatInput: input.chatInput};
}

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
