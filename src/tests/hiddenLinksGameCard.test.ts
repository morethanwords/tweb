import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeHiddenLinksRefreshHarness, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import type {Message, PeerSettings} from '@layer';

/**
 * A game's card is its button as much as the one under the message: a press on it plays the game. A sender whose
 * links and buttons the chat holds back (one it still offers to report or block) gets the card without its action.
 */

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => ''}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  // * the bubble's time is formatted in the language's locale
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
});

const PEER_ID = 5 as PeerId;

function makeHarness(peerSettings: PeerSettings) {
  const playGame = vi.fn();
  const chat: any = {
    type: ChatType.Chat,
    peerId: PEER_ID,
    isOurMessage: () => false,
    isOutMessage: () => false,
    isForwardOfForward: () => false,
    fullPeer: (): undefined => undefined,
    canSend: () => false,
    canChooseTheme: () => false,
    getPostAuthor: (): undefined => undefined,
    getMessageByPeer: (): undefined => undefined,
    appImManager: {customEmojiSize: undefined, playGame},
    getMessage: (): undefined => undefined
  };

  const harness = makeRenderMessageHarness(ChatBubbles, chat, {
    messageLinkPolicyState: {peerId: PEER_ID, peerSettings, forceHide: false, callbacks: new Set()}
  });

  return {harness, playGame};
}

/** A game the other side of a private chat sent through an inline bot */
async function renderGame(peerSettings: PeerSettings, changes: Partial<Message.message> = {}) {
  const message = {
    _: 'message',
    mid: 1,
    id: 1,
    peerId: PEER_ID,
    fromId: PEER_ID,
    peer_id: {_: 'peerUser', user_id: PEER_ID.toUserId()},
    date: 0,
    pFlags: {},
    message: '',
    media: {
      _: 'messageMediaGame',
      game: {_: 'game', pFlags: {}, id: '1', access_hash: '1', short_name: 'lumber', title: 'Lumberjack', description: 'Beat my score!'}
    },
    ...changes
  } as any as Message.message;

  const {harness, playGame} = makeHarness(peerSettings);
  const bubble = makeMessageBubble(PEER_ID, message.mid);
  await harness.renderMessage({
    message,
    bubble,
    middleware: getMiddleware().get()
  });

  const card = bubble.querySelector<HTMLElement>('.webpage');
  const press = () => harness.dispatchWebPageClick(card, new MouseEvent('click', {bubbles: true, cancelable: true}));
  return {bubble, card, press, playGame, message};
}

const knownSender = {_: 'peerSettings', pFlags: {}} as PeerSettings;
const unknownSender = {_: 'peerSettings', pFlags: {report_spam: true, add_contact: true, block_contact: true}} as PeerSettings;

test('a game\'s card plays the game', async() => {
  const {bubble, card, press, playGame, message} = await renderGame(knownSender);

  expect(card.textContent).toContain('Lumberjack');
  expect(card.querySelector('.webpage-footer')).not.toBeNull();
  expect(bubble.dataset.hiddenLinks).toBeUndefined();

  press();
  expect(playGame).toHaveBeenCalledExactlyOnceWith(message);
});

test('the card of a game from a sender whose buttons are held back plays nothing', async() => {
  const {bubble, card, press, playGame} = await renderGame(unknownSender);

  // * what the game is stays: its title and description
  expect(card.textContent).toContain('Lumberjack');
  expect(card.textContent).toContain('Beat my score!');
  expect(card.querySelector('.webpage-footer')).toBeNull();
  expect(card.tagName).toBe('DIV');
  // * the mark the bubble is drawn again by once the sender is known
  expect(bubble.dataset.hiddenLinks).toBe('1');

  press();
  expect(playGame).not.toHaveBeenCalled();
});

test('a game the account sent to such a sender keeps its card', async() => {
  const {bubble, card, press, playGame} = await renderGame(unknownSender, {pFlags: {out: true}});

  expect(card.querySelector('.webpage-footer')).not.toBeNull();
  expect(bubble.dataset.hiddenLinks).toBeUndefined();

  press();
  expect(playGame).toHaveBeenCalledOnce();
});

test('a game with a text of its own is drawn again once its sender turns out unknown', () => {
  // * the text is a Solid body, which takes a change of the policy where it stands; the card is the bubble's own
  const message = {
    _: 'message',
    mid: 1,
    id: 1,
    peerId: PEER_ID,
    date: 0,
    pFlags: {},
    message: 'Beat me',
    media: {_: 'messageMediaGame', game: {_: 'game', pFlags: {}, id: '1', access_hash: '1', short_name: 'lumber', title: 'Lumberjack'}}
  } as any as Message.message;
  const bubble = makeMessageBubble(PEER_ID, message.mid);
  document.body.append(bubble);
  const entry = {message, refreshPolicy: vi.fn()};
  const {harness, safeRenderMessage} = makeHiddenLinksRefreshHarness(ChatBubbles, {
    message,
    bubble,
    peerSettings: unknownSender,
    fields: {solidMessageBodies: new Map([[bubble, new Map([[message.mid, entry]])]])}
  });

  harness.refreshHiddenLinks(true);
  expect(safeRenderMessage).toHaveBeenCalledOnce();
  expect(bubble.dataset.hiddenLinks).toBe('1');
});
