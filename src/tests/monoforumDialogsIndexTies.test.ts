import '@helpers/peerIdPolyfill';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import {inputPeerUser} from '@/tests/helpers/dialogFilter';
import {makeMonoforumDialog, makeMonoforumDialogsStorage, makeSavedDialogsResult} from '@/tests/helpers/monoforumDialogs';

// The threads of a channel's direct messages are paged by their index: the next page starts after the last thread of
// the one before (`AutonomousDialogListBase`, the thread picker). Two threads whose last messages came in one second
// are still two places in the list: a page that ends on one of them goes on with the other.

const parentPeerId = (1000 as ChatId).toPeerId(true);
const [first, second, third, fourth] = [1, 2, 3, 4].map((userId) => (userId as UserId).toPeerId(false));
// * thread -> its top message; the second and the third were written in one second
const topMessages = new Map([[first, 40], [second, 31], [third, 30], [fourth, 10]]);
const dates = new Map([[40, 1000], [31, 900], [30, 900], [10, 800]]);

function setup(topMessages: Map<PeerId, number>, dates: Map<number, number>) {
  const pages = new Map<PeerId | undefined, PeerId[]>([
    [undefined, [first, second]],
    [second, [third, fourth]],
    [fourth, []]
  ]);
  const invokeApiSingleProcess = vi.fn(({params, processResult}: any) => {
    const threads = pages.get(params.offset_peer ? getPeerId(params.offset_peer) : undefined);
    const dialogs = threads.map((peerId) => makeMonoforumDialog(peerId, topMessages.get(peerId)));
    return Promise.resolve(processResult(makeSavedDialogsResult(dialogs, 4)));
  });

  return makeMonoforumDialogsStorage({
    apiManager: {invokeApiSingleProcess},
    appPeersManager: {getInputPeerById: (peerId: PeerId) => peerId?.isUser() ? inputPeerUser(+peerId.toUserId()) : undefined},
    appMessagesManager: {getMessageByPeer: (_peerId: PeerId, mid: number) => dates.has(mid) ? {date: dates.get(mid)} : undefined},
    appDraftsManager: {addMissedDialogsOrVoid: (): undefined => undefined}
  });
}

describe('monoforum dialogs: threads of one second', () => {
  test('a page that ends on one of them goes on with the other', async() => {
    const storage = setup(topMessages, dates);

    const firstPage = await storage.getDialogs({parentPeerId, limit: 2});
    expect(firstPage.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second]);

    // * where the list goes on from: the lowest index of the page
    const offsetIndex = Math.min(...firstPage.dialogs.map((dialog) => getDialogIndex(dialog, 'index_0')));
    const secondPage = await storage.getDialogs({parentPeerId, limit: 2, offsetIndex});
    expect(secondPage.dialogs.map((dialog) => dialog.peerId)).toEqual([third, fourth]);
  });

  test.each([
    ['', topMessages, dates],
    // * the ids of the two stand across 65536
    [' across 65536', new Map([[first, 65540], [second, 65537], [third, 65535], [fourth, 10]]), new Map([[65540, 1000], [65537, 900], [65535, 900], [10, 800]])]
  ])('they stand in the order the server gives them, by their last message%s', async(_, topMessages, dates) => {
    const storage = setup(topMessages, dates);

    await storage.getDialogs({parentPeerId, limit: 2});
    await storage.getDialogs({parentPeerId, limit: 2, offsetIndex: getDialogIndex(storage.getDialogByParent(parentPeerId, second), 'index_0')});

    const all = await storage.getDialogs({parentPeerId, limit: 4});
    expect(all.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second, third, fourth]);
    const indexes = all.dialogs.map((dialog) => getDialogIndex(dialog, 'index_0'));
    expect(indexes).toEqual(indexes.slice().sort((a, b) => b - a));
  });
});
