import {vi} from 'vitest';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import type {Message} from '@layer';
import {makeMessagesManager} from '@/tests/helpers/messageSending';

/** A manager that forwards from `fromPeerId`, where only the messages of `mids` are still there */
export function makeForwardingManager(fromPeerId: PeerId, mids: number[]) {
  const sending = makeMessagesManager();
  const {manager, invokeApiAfter} = sending;

  Object.assign(manager as any, {
    log: vi.fn(),
    appMessagesIdsManager: new AppMessagesIdsManager()
  });
  Object.assign((manager as any).apiManager, {
    getConfig: async() => ({forwarded_count_max: 100})
  });
  Object.assign((manager as any).appPeersManager, {
    peerId: (1 as UserId).toPeerId(false),
    canManageDirectMessages: () => false,
    isBotforum: () => false
  });

  vi.spyOn(manager, 'getMessageByPeer').mockImplementation((peerId, mid) => (
    peerId === fromPeerId && mids.includes(mid) ? {
      _: 'message',
      id: mid,
      mid,
      peerId,
      fromId: peerId,
      pFlags: {},
      date: 1,
      message: 'message ' + mid
    } as Message.message : undefined
  ));
  vi.spyOn(manager as any, 'generateForwardHeader').mockReturnValue(undefined);

  /** What the forwarding requests carried */
  const forwarded = (): any[] => invokeApiAfter.mock.calls
  .filter(([method]) => method === 'messages.forwardMessages')
  .map(([, params]) => params);

  return {...sending, forwarded};
}
