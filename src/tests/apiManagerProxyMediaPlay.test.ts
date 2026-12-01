import {describe, it, expect, vi} from 'vitest';
import rootScope from '@lib/rootScope';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';

vi.mock('@environment/webpSupport', () => ({default: true}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

describe('ApiManagerProxy broadcast events', () => {
  async function sendFromAccount(name: string, accountNumber: number) {
    const apiManagerProxy: any = (await import('@lib/apiManagerProxy')).default;
    const listener = apiManagerProxy.listeners.event.values().next().value;
    listener.callback({name, args: [], accountNumber});
  }

  it('hands media_play of a tab on another account on, so the media of every tab pauses', async() => {
    const dispatched = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
    await sendFromAccount('media_play', getCurrentAccount() + 1);
    expect(dispatched).toHaveBeenCalledWith('media_play');
  });

  it('still drops an ordinary event of another account', async() => {
    const dispatched = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
    dispatched.mockClear();
    await sendFromAccount('peer_title_edit', getCurrentAccount() + 1);
    expect(dispatched).not.toHaveBeenCalled();
  });
});
