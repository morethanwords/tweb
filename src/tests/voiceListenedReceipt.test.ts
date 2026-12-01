import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import '@helpers/peerIdPolyfill';

// * the workers it would start: nothing here downloads
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

/**
 * An unplayed voice or round message tells its sender it was listened to once it plays. A seek of a paused one (a link
 * to a moment of it, the progress bar) moves its clock, and the browser says so with a `timeupdate`, but nothing played.
 */

let AppMediaPlaybackController: typeof import('@components/appMediaPlaybackController').AppMediaPlaybackController;
let rootScope: typeof import('@lib/rootScope').default;

beforeAll(async() => {
  stubBrowserGlobals();
  AppMediaPlaybackController = (await import('@components/appMediaPlaybackController')).AppMediaPlaybackController;
  rootScope = (await import('@lib/rootScope')).default;
});

const PEER_ID = (500 as ChatId).toPeerId(true);
const MID = 21;

function addMedia(docType: string, options: {unread?: boolean, out?: boolean} = {}) {
  const readMessages = vi.fn();
  // * what `construct` gives it, without the rest of the app
  const controller: InstanceType<typeof AppMediaPlaybackController> = Object.assign(new AppMediaPlaybackController() as any, {
    managers: {appMessagesManager: {readMessages}},
    container: document.createElement('div')
  });

  const message: any = {
    _: 'message',
    peerId: PEER_ID,
    mid: MID,
    fromId: options.out ? rootScope.myId : (777 as UserId).toPeerId(false),
    pFlags: {media_unread: options.unread ?? true},
    media: {_: 'messageMediaDocument', document: {_: 'document', id: '1', type: docType, attributes: [] as any[]}}
  };

  const media = controller.addMedia({message, autoload: false});
  return {media, readMessages};
}

test.each(['voice', 'round'])('a %s message seeked while paused is not reported as listened', (docType) => {
  const {media, readMessages} = addMedia(docType);
  media.dispatchEvent(new Event('seeked'));
  media.dispatchEvent(new Event('timeupdate'));

  expect(readMessages).not.toHaveBeenCalled();
});

test.each(['voice', 'round'])('a %s message is reported as listened once, when it plays', (docType) => {
  const {media, readMessages} = addMedia(docType);
  media.dispatchEvent(new Event('playing'));
  media.dispatchEvent(new Event('timeupdate'));
  media.dispatchEvent(new Event('playing'));

  expect(readMessages).toHaveBeenCalledTimes(1);
  expect(readMessages).toHaveBeenCalledWith(PEER_ID, [MID]);
});

test.each([
  ['music', () => addMedia('audio')],
  ['a voice message already played', () => addMedia('voice', {unread: false})],
  ['an own voice message', () => addMedia('voice', {out: true})]
])('%s is never reported', (_, arrange) => {
  const {media, readMessages} = arrange();
  media.dispatchEvent(new Event('playing'));

  expect(readMessages).not.toHaveBeenCalled();
});
