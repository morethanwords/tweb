import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Update} from '@layer';
import {makeMonoforumDialog, makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';

// A thread of a channel's direct messages is marked unread (or no longer) by an update that names the channel and the
// thread. The thread keeps the mark itself: it is set whether or not the channel's own dialog is loaded - the threads
// are listed when the channel's direct messages are opened from the channel, wherever it is in the chat list.

const channelId = 1000 as ChatId;
const parentPeerId = channelId.toPeerId(true);
const threadPeerId = (1 as UserId).toPeerId(false);

// * `threadsLoaded`: the channel's direct messages were opened, their threads are here
function setup(parentDialogLoaded: boolean, threadsLoaded = true) {
  const dispatchEvent = vi.fn();
  const invokeApiSingleProcess = vi.fn(() => new Promise<never>(() => {}));
  const monoforumDialogsStorage = makeMonoforumDialogsStorage({
    rootScope: {dispatchEvent},
    apiManager: {invokeApiSingleProcess},
    appPeersManager: {getInputPeerById: (): any => ({_: 'inputPeerEmpty'})}
  });
  if(threadsLoaded) {
    (monoforumDialogsStorage as any).saveDialogs({parentPeerId, dialogs: [makeMonoforumDialog(threadPeerId, 10)], count: 1});
  }

  const manager = new AppMessagesManager();
  const parentDialog = {_: 'dialog', peerId: parentPeerId, pFlags: {}} as any;
  const scheduleHandleNewDialogs = vi.fn();
  Object.assign(manager as any, {
    monoforumDialogsStorage,
    appPeersManager: {
      getPeerId,
      isMonoforum: (peerId: PeerId) => peerId === parentPeerId
    },
    rootScope: {dispatchEvent},
    scheduleHandleNewDialogs
  });
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(parentDialogLoaded ? parentDialog : undefined);

  const markThread = (unread: boolean) => (manager as any).onUpdateDialogUnreadMark({
    _: 'updateDialogUnreadMark',
    peer: {_: 'dialogPeer', peer: {_: 'peerChannel', channel_id: channelId}},
    saved_peer_id: {_: 'peerUser', user_id: threadPeerId.toUserId()},
    pFlags: unread ? {unread: true} : {}
  } as Update.updateDialogUnreadMark);

  const thread = () => monoforumDialogsStorage.getDialogByParent(parentPeerId, threadPeerId);
  return {markThread, thread, parentDialog, dispatchEvent, scheduleHandleNewDialogs, monoforumDialogsStorage, invokeApiSingleProcess};
}

describe('monoforum: a thread marked unread', () => {
  test.each([true, false])('is marked and unmarked, the channel\'s dialog loaded: %s', (parentDialogLoaded) => {
    const {markThread, thread, parentDialog, dispatchEvent} = setup(parentDialogLoaded);

    markThread(true);
    expect(thread().pFlags.unread_mark).toBe(true);
    expect(dispatchEvent).toHaveBeenLastCalledWith('monoforum_dialogs_update', {dialogs: [thread()]});
    // * the channel's own dialog is not the thread
    expect(parentDialog.pFlags.unread_mark).toBeUndefined();

    markThread(false);
    expect(thread().pFlags.unread_mark).toBeUndefined();
  });

  test('of direct messages never opened asks for nothing, then or with the messages after it', async() => {
    const {markThread, monoforumDialogsStorage, invokeApiSingleProcess} = setup(false, false);

    markThread(true);
    monoforumDialogsStorage.checkLastMessageForExistingDialog({
      _: 'message',
      peerId: parentPeerId,
      mid: 20,
      saved_peer_id: {_: 'peerUser', user_id: 2},
      pFlags: {unread: true}
    } as any);
    await Promise.resolve();
    await Promise.resolve();

    expect(invokeApiSingleProcess).not.toHaveBeenCalled();
  });

  test('the channel\'s dialog that is not loaded is still asked for', () => {
    const {markThread, scheduleHandleNewDialogs} = setup(false);

    markThread(true);
    expect(scheduleHandleNewDialogs).toHaveBeenCalledWith(parentPeerId);
  });
});
