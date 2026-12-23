import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';

const peerId = (42 as UserId).toPeerId(false);

function sendFile(clearDraft: boolean, canUndo: boolean) {
  const manager = new AppMessagesManager();
  const clearDraftSpy = vi.fn();
  const queued: string[] = [];
  const message = {_: 'message', id: 1, mid: 1, peerId, pFlags: {is_outgoing: true}, date: 0, message: '', random_id: '1'};
  Object.assign(manager as any, {
    log: Object.assign(vi.fn(), {error: vi.fn()}),
    appPeersManager: {
      getPeerMigratedTo: (): PeerId => undefined,
      getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '0'})
    },
    appDocsManager: {getDoc: (): undefined => undefined},
    appDraftsManager: {clearDraft: clearDraftSpy},
    paidMessagesQueue: {add: () => queued.push('queued')},
    apiManager: {invokeApi: vi.fn(() => new Promise(noop))},
    apiFileManager: {invokeApiWithReference: vi.fn(() => new Promise(noop))},
    setTyping: () => Promise.resolve()
  });
  vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'checkSendOptions').mockResolvedValue(undefined);
  vi.spyOn(manager as any, 'generateOutgoingMessage').mockReturnValue(message);
  vi.spyOn(manager as any, 'beforeMessageSending').mockImplementation(noop);
  vi.spyOn(manager as any, 'getInputEntities').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'makeDocumentAndMetaForSendingFile').mockReturnValue({attachType: 'voice'});

  void manager.sendFile({
    peerId,
    file: {_: 'document', id: '1', access_hash: '0', file_reference: new Uint8Array()} as any,
    isVoiceMessage: true,
    isMedia: true,
    clearDraft,
    confirmedPaymentResult: {starsAmount: 5, canUndo}
  } as any);

  return {clearDraftSpy, queued};
}

describe('a paid file that can be undone', () => {
  test('clears the draft kept here as it is queued, not when it goes', async() => {
    const {clearDraftSpy, queued} = sendFile(true, true);
    await pause(10);
    expect(queued).toEqual(['queued']);
    expect(clearDraftSpy).toHaveBeenCalledTimes(1);
    expect(clearDraftSpy).toHaveBeenCalledWith(expect.objectContaining({peerId}));
  });

  test('one sent without clearing the draft leaves it', async() => {
    const {clearDraftSpy, queued} = sendFile(false, true);
    await pause(10);
    expect(queued).toEqual(['queued']);
    expect(clearDraftSpy).not.toHaveBeenCalled();
  });
});
