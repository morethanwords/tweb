// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import loadServiceText from '@/tests/helpers/serviceText';
import outputPeer from '@/tests/helpers/outputPeer';
import type {AppManagers} from '@lib/managers';
import {MessageAction} from '@layer';

const ALICE = 2 as PeerId;
const BOB = 3 as PeerId;

vi.mock('@components/wrappers/getPeerTitle', () => ({
  default: async({peerId, managers, useManagers}: {peerId: PeerId, managers?: AppManagers, useManagers?: boolean}) =>
    useManagers ? (await managers!.appUsersManager.getUser(peerId.toUserId())).first_name :
      peerId === ALICE ? 'Alice' : 'Bob'
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

describe('service messages that would show their constructor instead of a text', () => {
  let service: Awaited<ReturnType<typeof loadServiceText>>;

  const near = (from: PeerId, to: PeerId, distance: number): MessageAction => ({
    _: 'messageActionGeoProximityReached',
    from_id: outputPeer(from),
    to_id: outputPeer(to),
    distance
  });
  const offer = {_: 'messageActionStarGiftOnchainOffer', pFlags: {}} as MessageAction;

  beforeAll(async() => {
    service = await loadServiceText(ALICE);
  });

  it('a group that became a supergroup', async() => {
    expect(await service.text({_: 'messageActionChatMigrateTo', channel_id: 5})).toBe('This group was upgraded to a supergroup');
  });

  it('a screenshot of the chat', async() => {
    expect(await service.text({_: 'messageActionScreenshotTaken'})).toBe('Alice took a screenshot!');
    expect(await service.text({_: 'messageActionScreenshotTaken'}, true)).toBe('You took a screenshot!');
  });

  it('someone sharing a location coming near', async() => {
    const {text, myId} = service;
    expect(await text(near(ALICE, myId, 200))).toBe('Alice is now within 200 m from you');
    expect(await text(near(myId, ALICE, 1500))).toBe('You are now within 1.5 km from Alice');
    expect(await text(near(ALICE, BOB, 3000))).toBe('Alice is now within 3 km from Bob');
  });

  it('names people as the account a notification came to knows them', async() => {
    const {wrapMessageActionTextNew, makeMessage} = service;
    const managers = {
      appUsersManager: {getUser: async() => ({first_name: 'Mom'})},
      rootScope: {getMyId: async() => BOB}
    } as any as AppManagers;
    const notification = (action: MessageAction) => wrapMessageActionTextNew({message: makeMessage(action), plain: true, managers});

    expect(await notification({_: 'messageActionScreenshotTaken'})).toBe('Mom took a screenshot!');
    expect(await notification(near(ALICE, BOB, 200))).toBe('Mom is now within 200 m from you');
  });

  it('an on-chain offer for a gift, which the client cannot show yet', async() => {
    const {text, wrapMessageActionTextNew, makeMessage} = service;
    expect(await text(offer)).toMatch(/not supported/i);

    const preview = await wrapMessageActionTextNew({message: makeMessage(offer), noLinks: true});
    expect(preview.textContent).toBe('Unsupported Message');
    expect(preview.querySelector('a')).toBeNull();
  });
});
