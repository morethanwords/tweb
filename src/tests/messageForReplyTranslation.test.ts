import type {Message} from '@layer';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// wrapRichText's graph starts the app's workers on import, messageForReply's builds the sidebars
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarLeft', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/sidebarRight', () => import('@/tests/mocks/stubModule'));
// * the chat's translation is off: what a preview shows is the original
vi.mock('@hooks/usePeerTranslation', () => ({
  default: () => ({enabled: () => false, language: () => 'de'})
}));
vi.mock('@stores/peerLanguage', () => ({processMessageForTranslation: vi.fn()}));

const PEER_ID = 5 as PeerId;
const CAPTION = 'the album\'s caption';

function albumItem(mid: number, caption = ''): Message.message {
  return {
    _: 'message',
    pFlags: {out: true},
    id: mid,
    mid,
    date: 1,
    message: caption,
    totalEntities: [],
    grouped_id: '77',
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photoEmpty', id: '1'}},
    peer_id: {_: 'peerUser', user_id: PEER_ID},
    peerId: PEER_ID,
    fromId: PEER_ID
  };
}

// the first import of messageForReply's graph is most of this test: ~20 s on a cold cache
describe('a reply\'s preview of a message that can be translated', {timeout: 60_000}, () => {
  // * one's own messages are translated as the others' are, so the preview of a reply to one goes through the
  // * translation's path too, and shows what it showed before: an album's caption, whichever of its items is replied to
  it('shows the album\'s caption for an item without one', async() => {
    stubBrowserGlobals();
    const {default: wrapMessageForReply} = await import('@components/wrappers/messageForReply');
    const {getMiddleware} = await import('@helpers/middleware');
    const middleware = getMiddleware();
    const captioned = albumItem(2, CAPTION);
    const fragment = await wrapMessageForReply({
      message: albumItem(1),
      canTranslate: true,
      middleware: middleware.get(),
      managers: {
        appMessagesManager: {getGroupedText: async() => captioned}
      } as any
    });

    const div = document.createElement('div');
    div.append(fragment);
    await vi.waitFor(() => expect(div.textContent).toContain(CAPTION));
    middleware.destroy();
  });
});
