import createUpdatesManager from '@/tests/helpers/updatesManager';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';

const CHANNEL_ID = 50 as ChatId;

function setup() {
  const {manager} = createUpdatesManager();
  const getChannelDifference = manager.getChannelDifference = vi.fn();
  const storage = createDialogsStorage({
    appPeersManager: {isChannel: () => true, isForum: () => false},
    appChatsManager: {getChat: () => ({_: 'channel', pFlags: {}})}
  });
  Object.assign(storage, {apiUpdatesManager: manager});
  const saveDialog = (pts: number) => storage.saveDialog({
    dialog: makeDialog(0, {peer: {_: 'peerChannel', channel_id: CHANNEL_ID}, top_message: 1, pts})
  });

  return {manager, getChannelDifference, saveDialog};
}

describe('the dialog of a channel looked at before it was joined', () => {
  test('ahead of what is kept, asks for the posts between', () => {
    const {manager, getChannelDifference, saveDialog} = setup();
    manager.addChannelState(CHANNEL_ID, 10);
    saveDialog(14);
    expect(getChannelDifference).toHaveBeenCalledExactlyOnceWith(CHANNEL_ID);
  });

  test('of the same pts, or of a channel not met before, asks for nothing', () => {
    const {manager, getChannelDifference, saveDialog} = setup();
    saveDialog(14);
    expect(manager.getChannelPts(CHANNEL_ID)).toBe(14);
    saveDialog(14);
    expect(getChannelDifference).not.toHaveBeenCalled();
  });
});
