import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {BroadcastEvents} from '@lib/rootScope';
import noop from '@helpers/noop';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import startManager from '@/tests/helpers/startManager';

const USER_ID = 7;
const peerId = USER_ID.toPeerId(false);

/** The worker with a chat that has never had a message, listed for the draft kept in it */
function setup(topMessage: number) {
  const manager = new AppMessagesManager();
  const dispatchEvent = vi.fn();
  const listeners: Partial<Record<keyof BroadcastEvents, (event: any) => void>> = {};
  const dialogsStorage = createDialogsStorage({rootScope: {dispatchEvent}, peersStorage: {releasePeer: noop}});
  dialogsStorage.saveDialog({dialog: makeDialog(USER_ID, {top_message: 0}) as any});
  dialogsStorage.getDialogOnly(peerId)!.top_message = topMessage;

  startManager(manager, {
    clear: noop,
    apiManager: {getAppConfig: () => new Promise(noop)},
    dialogsStorage,
    rootScope: {
      dispatchEvent,
      addEventListener: (name: keyof BroadcastEvents, listener: (event: any) => void) => listeners[name] = listener
    }
  });

  return {
    clearDraft: () => listeners.draft_updated!({peerId, draft: undefined}),
    isListed: () => !!dialogsStorage.getDialogOnly(peerId),
    dropped: () => dispatchedEvents(dispatchEvent, 'dialog_draft').map(({drop}) => drop)
  };
}

test('a chat whose first message is on its way stays listed when the draft goes with the message', () => {
  const {clearDraft, isListed, dropped} = setup(0.0001);
  clearDraft();
  expect(isListed()).toBe(true);
  expect(dropped()).toEqual([false]);
});

test('a chat with nothing but the draft leaves the list with it', () => {
  const {clearDraft, isListed, dropped} = setup(0);
  clearDraft();
  expect(isListed()).toBe(false);
  expect(dropped()).toEqual([true]);
});
