import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import outputPeer from '@/tests/helpers/outputPeer';
import type {Message, MessageAction} from '@layer';

const MY_ID = 1 as PeerId;

/**
 * What a service message of the chat with `peerId` says in English, the same as an element and as plain text.
 * `getPeerTitle` and `apiManagerProxy` are the test file's own mocks: `vi.mock` is hoisted only there.
 */
export default async function loadServiceText(peerId: PeerId) {
  stubBrowserGlobals();
  const {default: wrapMessageActionTextNew} = await import('@components/wrappers/messageActionTextNew');
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.myId = MY_ID;
  applyLocalLangPack();

  const makeMessage = (action: MessageAction, out?: boolean) => ({
    _: 'messageService',
    pFlags: out ? {out: true} : {},
    id: 10,
    mid: 10,
    peerId,
    fromId: out ? MY_ID : peerId,
    peer_id: outputPeer(peerId),
    date: 1,
    action
  }) as Message.messageService;

  const text = async(action: MessageAction, out?: boolean) => {
    const message = makeMessage(action, out);
    const [element, plain] = await Promise.all([
      wrapMessageActionTextNew({message}),
      wrapMessageActionTextNew({message, plain: true})
    ]);

    expect(plain).toBe(element.textContent);
    return plain;
  };

  return {text, makeMessage, wrapMessageActionTextNew, myId: MY_ID};
}
