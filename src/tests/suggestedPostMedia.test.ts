import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import type {SuggestedPost} from '@layer';

const TERMS: SuggestedPost.suggestedPost = {
  _: 'suggestedPost',
  pFlags: {},
  price: {_: 'starsAmount', amount: 50, nanos: 0},
  schedule_date: 2000000000
};

function setup() {
  const {manager, invokeApiAfter} = makeMessagesManager();
  const generate = vi.mocked(manager.generateOutgoingMessage).getMockImplementation()!;
  vi.mocked(manager.generateOutgoingMessage).mockImplementation((peerId, options) => {
    return Object.assign(generate(peerId, options), {suggested_post: options.suggestedPost && TERMS});
  });
  Object.assign((manager as any).appPeersManager, {isBotforum: () => false, canManageDirectMessages: () => false});
  return {manager, invokeApiAfter};
}

test('a media suggested as a post goes with its price and time', async() => {
  const {manager, invokeApiAfter} = setup();
  void manager.sendOther({
    peerId,
    inputMedia: {_: 'inputMediaGeoPoint', geo_point: {_: 'inputGeoPoint', lat: 1, long: 2}},
    forceOrdinary: true,
    suggestedPost: {stars: 50, timestamp: TERMS.schedule_date}
  });
  await vi.waitFor(() => expect(invokeApiAfter).toHaveBeenCalled());
  const [method, params] = invokeApiAfter.mock.calls[0];
  expect(method).toBe('messages.sendMedia');
  expect(params.suggested_post).toEqual(TERMS);
});
