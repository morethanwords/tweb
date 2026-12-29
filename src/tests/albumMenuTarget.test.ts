// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import showReactedListPopup from '@components/popups/reactedList';
import {makeHistoryManager} from '@/tests/helpers/messagesHistory';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message} from '@layer';

vi.mock('@components/popups/reactedList', () => ({default: vi.fn()}));
vi.mock('@stores/appState', () => ({useIsFrozen: () => false, useAppConfig: () => ({}), useAppState: () => [{appConfig: {}}]}));

const PEER_ID = (5 as ChatId).toPeerId(true);

function makeAlbum(parts: Partial<Message.message>[]) {
  return parts.map((part, idx) => ({
    _: 'message', mid: idx + 1, peerId: PEER_ID, date: 0, message: '', grouped_id: 'album', pFlags: {out: true}, ...part
  }) as any as Message.message);
}

test('the reactions of an album are listed from any of its items', async() => {
  const album = makeAlbum([{reactions: {_: 'messageReactions', pFlags: {}, results: [], recent_reactions: [{} as any]}}, {}]);
  const instance = Object.assign(new ChatContextMenu({type: ChatType.Chat, appConfig: {}} as any, {} as any), {
    message: album[1], mainMessage: album[0], groupedMessages: album, mid: 2, peerId: PEER_ID, canOpenReactedList: true
  }) as any;
  instance.setButtons();
  const button = instance.buttons.find((button: any) => button.localName === 'views' && button.verify() === true);
  expect(button).toBeDefined();
  button.onClick();
  expect(showReactedListPopup).toHaveBeenCalledWith(album[0]);
});

test.each([
  ['with a caption, the captioned message', 2, 2],
  ['without one, its first message', undefined, 1]
])('the arrow edits of an album %s', async(_, captioned, expected) => {
  const album = makeAlbum([{fromId: PEER_ID}, {fromId: PEER_ID}]);
  if(captioned) album[captioned - 1].message = 'caption';
  const manager = makeHistoryManager(PEER_ID, album);
  manager.preparingText = new Map();
  manager.canEditMessage = async() => true;
  manager.getMessagesByGroupedId = () => album;
  manager.getGroupsFirstMessage = () => album[0];
  const message = await (manager as AppMessagesManager).getFirstMessageToEdit({peerId: PEER_ID, up: true});
  expect(message?.mid).toBe(expected);
});
