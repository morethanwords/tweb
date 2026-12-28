import '@helpers/peerIdPolyfill';
import {AppChatsManager} from '@appManagers/appChatsManager';

const CHAT_ID = 300 as ChatId;

describe('a basic group deleted for everyone', () => {
  const setup = (invokeApi: () => Promise<boolean>) => {
    const dropDialogOnDeletion = vi.fn();
    const manager = Object.assign(Object.create(AppChatsManager.prototype), {
      apiManager: {invokeApi},
      dialogsStorage: {dropDialogOnDeletion}
    }) as AppChatsManager;
    return {manager, dropDialogOnDeletion};
  };

  test('goes from the list, which the server\'s bare answer does not say', async() => {
    const {manager, dropDialogOnDeletion} = setup(async() => true);
    await manager.deleteChat(CHAT_ID);
    expect(dropDialogOnDeletion).toHaveBeenCalledWith(CHAT_ID.toPeerId(true));
  });

  test('stays when the server refuses', async() => {
    const {manager, dropDialogOnDeletion} = setup(() => Promise.reject({type: 'CHAT_ADMIN_REQUIRED'}));
    await expect(manager.deleteChat(CHAT_ID)).rejects.toMatchObject({type: 'CHAT_ADMIN_REQUIRED'});
    expect(dropDialogOnDeletion).not.toHaveBeenCalled();
  });
});
