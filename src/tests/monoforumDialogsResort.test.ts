import '@helpers/peerIdPolyfill';
import {makeMonoforumDialog, makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';

// The threads of each channel's direct messages are kept in their order (a thread with a newer message or draft goes
// up). Threads of two channels that change in one tick - one batch of updates, the drafts synced at once - are both
// put in order, not only the first channel's.

const [firstChannel, secondChannel] = [1000, 2000].map((chatId) => (chatId as ChatId).toPeerId(true));
const [older, newer] = [1, 2].map((userId) => (userId as UserId).toPeerId(false));

function setup() {
  // * top message -> its date
  const dates = new Map([[10, 100], [20, 200]]);
  const storage = makeMonoforumDialogsStorage({
    appMessagesManager: {getMessageByPeer: (_peerId: PeerId, mid: number) => ({date: dates.get(mid)})}
  });

  for(const parentPeerId of [firstChannel, secondChannel]) {
    (storage as any).saveDialogs({
      parentPeerId,
      dialogs: [makeMonoforumDialog(newer, 20), makeMonoforumDialog(older, 10)],
      count: 2
    });
  }

  const order = (parentPeerId: PeerId) => (storage as any).getDialogCollection(parentPeerId).items.map((dialog: any) => dialog.peerId);
  return {storage, order};
}

describe('monoforum dialogs: keeping the threads in order', () => {
  test('threads of two channels changed in one tick are both put in order', async() => {
    const {storage, order} = setup();
    expect(order(firstChannel)).toEqual([newer, older]);
    expect(order(secondChannel)).toEqual([newer, older]);

    // * a draft newer than every message lifts the older thread of each channel
    for(const parentPeerId of [firstChannel, secondChannel]) {
      const dialog = storage.getDialogByParent(parentPeerId, older);
      dialog.draft = {_: 'draftMessage', pFlags: {}, message: 'hi', date: 300};
      storage.updateDialogIndex(dialog);
    }

    await Promise.resolve();
    expect(order(firstChannel)).toEqual([older, newer]);
    expect(order(secondChannel)).toEqual([older, newer]);
  });
});
