import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {makeTopPeersManager, makeUser} from '@/tests/helpers/contactsManager';

const id = (userId: number) => (userId as UserId).toPeerId(false);
const [ME, ALICE, BOB, CAROL, BOT] = [1, 10, 20, 30, 40].map(id);
const DECAY = 1000;
const LIST_TIME = 1700000000;

function make(correspondents: any = {peers: [{id: ALICE, rating: 2}, {id: BOB, rating: 1.5}], cachedTime: LIST_TIME * 1000, disabled: false}) {
  const made = makeTopPeersManager({correspondents});
  const manager = made.manager as any;
  manager.apiManager.getConfig = async() => ({rating_e_decay: DECAY});
  manager.users = {40: {...makeUser(40 as UserId, 'Bot'), pFlags: {bot: true}}};
  const order = async() => (await made.manager.getTopPeers('correspondents')).map((peer) => peer.id);
  return {...made, order};
}

describe('frequent contacts after a message sent', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue((LIST_TIME + 100) * 1000);
  });

  it('raises the one written to, in the list already served too', async() => {
    const {manager, order, invokeApi, state} = make();
    expect(await order()).toEqual([ALICE, BOB]);

    await manager.raiseTopPeer(BOB, LIST_TIME + 10);
    expect(await order()).toEqual([BOB, ALICE]);
    expect(state.topPeersCache.correspondents.peers[0].rating).toBeCloseTo(1.5 + Math.exp(10 / DECAY));
    expect(state.topPeersCache.correspondents.cachedTime).toBe(LIST_TIME * 1000);
    expect(invokeApi).not.toHaveBeenCalled();
  });

  it('adds a person who was not in it', async() => {
    const {manager, order} = make();
    await manager.raiseTopPeer(CAROL, LIST_TIME + 10);
    expect(await order()).toEqual([ALICE, BOB, CAROL]);
  });

  it.each([
    ['a bot', BOT, LIST_TIME + 10],
    ['oneself', ME, LIST_TIME + 10],
    ['a group', (50 as ChatId).toPeerId(true), LIST_TIME + 10],
    ['a message the list already counts', BOB, LIST_TIME]
  ])('leaves it as it is for %s', async(_, peerId, date) => {
    const {manager, order, pushToState} = make();
    await manager.raiseTopPeer(peerId, date);
    expect(await order()).toEqual([ALICE, BOB]);
    expect(pushToState).not.toHaveBeenCalled();
  });

  it.each([
    ['suggestions are off', true],
    ['it is not known whether they are', undefined]
  ])('collects nothing while %s', async(_, disabled) => {
    const {manager, state} = make({peers: [], cachedTime: LIST_TIME * 1000, disabled});
    await manager.raiseTopPeer(BOB, LIST_TIME + 10);
    expect(state.topPeersCache.correspondents.peers).toEqual([]);
  });
});
