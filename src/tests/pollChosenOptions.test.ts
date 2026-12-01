import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble, makeRenderState} from '@/tests/helpers/chatBubbles';
import EventListenerBase from '@helpers/eventListenerBase';
import {getMiddleware} from '@helpers/middleware';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import pollStyles from '@components/chat/bubbleParts/pollMessageContent/styles.module.scss';
import checkboxStyles from '@components/staticCheckbox.module.scss';
import '@helpers/peerIdPolyfill';

/**
 * In a poll of several answers, what is ticked is voted for when Vote is pressed. Answers added by members can be
 * deleted meanwhile, which moves the ones below them up the list: a tick stays on its answer, not on its place, and the
 * tick of a deleted answer goes with it.
 */

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Member'}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));

const MY_USER_ID = 1;
// * what crosses between the tab and the worker is copied
const overPort = <T>(value: T): T => structuredClone(value);

let ChatBubbles: any, AppPollsManager: any, registerHotReloadGuard: any, TranslatableMessageTsx: any;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  ({AppPollsManager} = await import('@appManagers/appPollsManager'));
  ({registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider'));
  ({TranslatableMessageTsx} = await import('@components/translatableMessage'));
  (await import('@stores/appState')).setAppStateSilent('appConfig', {} as any);
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
});

const AUTHOR = {_: 'peerUser', user_id: 777};
const MEMBER = {_: 'peerUser', user_id: 778};
const GROUP = {_: 'peerChat', chat_id: 100};

const text = (value: string) => ({_: 'textWithEntities', text: value, entities: [] as any[]});
const answer = (label: string, byte: number) => ({_: 'pollAnswer', text: text(label), option: new Uint8Array([byte])});
// * only an answer added after the poll was posted has `added_by`, and only such an answer can be deleted
const addedAnswer = (label: string, byte: number, addedBy = AUTHOR) => ({...answer(label, byte), added_by: addedBy, date: 1790000000 + byte});

const POLL = {
  _: 'poll',
  id: '9',
  pFlags: {multiple_choice: true, open_answers: true, revoting_disabled: true},
  question: text('Who should moderate this group?'),
  answers: [
    answer('Nobody', 1),
    addedAnswer('First', 2),
    addedAnswer('Alice', 3, MEMBER),
    addedAnswer('Bob', 4),
    addedAnswer('Last', 5)
  ],
  hash: '1'
};

// * one answer only: a press votes at once
const SINGLE_POLL: typeof POLL = {...POLL, pFlags: {...POLL.pFlags, multiple_choice: undefined}};

const messageWith = (poll: typeof POLL) => ({
  _: 'message',
  id: 5,
  pFlags: {},
  from_id: AUTHOR,
  peer_id: GROUP,
  date: 1790000000,
  message: '',
  media: {_: 'messageMediaPoll', pFlags: {}, poll, results: {_: 'pollResults', pFlags: {}}}
});

const pollWithAnswers = (answers: any[], poll = POLL) => ({
  _: 'updateMessagePoll',
  poll_id: poll.id,
  poll: {...poll, answers},
  results: {_: 'pollResults', pFlags: {}}
});

const click = (element: Element) => element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
// * a deleted answer's row stays, fading out, until a transitionend that jsdom never fires
const rows = (bubble: Element) => Array.from(bubble.querySelectorAll('[data-poll-option-idx]:not(.fade-2-exit-active)'));
const labelOf = (row: Element) => row.querySelector('.translatable-message').textContent;
const fadingRow = (bubble: Element, label: string) => Array.from(bubble.querySelectorAll('[data-poll-option-idx].fade-2-exit-active'))
.find((row) => labelOf(row) === label);
const shown = (bubble: Element) => rows(bubble).map(labelOf);
const ticked = (bubble: Element) => rows(bubble).filter((row) => row.querySelector('.' + checkboxStyles.checked)).map(labelOf);
const labelOfBytes = (bytes: Uint8Array) => POLL.answers.find((answer) => compareUint8Arrays(answer.option, bytes))?.text.text;

/** the group with the poll open in this tab: the bubble, its poll and the polls manager behind it are the client's own */
async function openPoll(poll = POLL) {
  const requests: {method: string, params: any}[] = [];
  const tabEvents: any = new EventListenerBase();
  const updateHandlers: Record<string, (update: any) => void> = {};

  const pollsManager = Object.assign(new AppPollsManager(), {
    apiManager: {invokeApi: async(method: string, params: any): Promise<void> => void requests.push({method, params})},
    apiUpdatesManager: {
      addMultipleEventsListeners: (handlers: any) => Object.assign(updateHandlers, handlers),
      processUpdateMessage: () => {}
    },
    appMessagesManager: {isEphemeralMessage: () => false, saveMessageMedia: () => {}, getMessageByPeer: () => {}},
    appPeersManager: {getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerChat', chat_id: peerId.toChatId()})},
    rootScope: {
      addEventListener: () => {},
      dispatchEvent: (name: string, payload: any) => tabEvents.dispatchEvent(name, overPort(payload))
    },
    log: () => {}
  });
  pollsManager.after();

  const pollsManagerFromTab = new Proxy({}, {
    get: (_, method: string) => async(...args: any[]) => overPort(await pollsManager[method](...overPort(args)))
  });
  const silentManager = new Proxy({}, {get: () => () => Promise.resolve(undefined)});
  const managers = new Proxy({}, {get: (_, name) => name === 'appPollsManager' ? pollsManagerFromTab : silentManager});
  registerHotReloadGuard({rootScope: Object.assign(tabEvents, {managers, myId: MY_USER_ID}), TranslatableMessageTsx});

  // * what saving a received poll message makes of it
  const message: any = structuredClone(messageWith(poll));
  message.mid = message.id;
  message.peerId = message.peer_id.chat_id.toPeerId(true);
  message.fromId = message.from_id.user_id.toPeerId(false);
  Object.assign(message.media, pollsManager.savePoll(message.media.poll, message.media.results, message));

  const chat = {
    type: 'chat',
    peerId: message.peerId,
    peer: {_: 'chat', id: message.peerId.toChatId(), pFlags: {}, title: 'Group'},
    isLikeGroup: true,
    isAnyGroup: true,
    autoDownload: {},
    animationGroup: 'chat',
    isOurMessage: () => false,
    isOutMessage: () => false,
    isForwardOfForward: () => false,
    canSend: () => Promise.resolve(true),
    canChooseTheme: () => false,
    getPostAuthor: (): undefined => undefined,
    getMessageByPeer: (): undefined => undefined,
    getMessage: (): undefined => undefined,
    appImManager: {customEmojiSize: undefined as any}
  };
  const bubbles = Object.assign(Object.create(ChatBubbles.prototype), {chat, managers, ...makeRenderState()});

  const bubble = makeMessageBubble(message.peerId, message.mid);
  document.body.replaceChildren(bubble);
  const {promises} = await bubbles.renderMessage({message: overPort(message), bubble, middleware: getMiddleware().get()});
  await Promise.allSettled(promises);
  await vi.waitFor(() => expect(shown(bubble)).toContain('Alice'));

  const receiveUpdate = (update: any) => updateHandlers[update._](overPort(update));
  const tick = (label: string) => click(rows(bubble).find((row) => labelOf(row) === label).querySelector('.' + pollStyles.clickableArea));
  const vote = async() => {
    click(bubble.querySelector('.' + pollStyles.footerButton));
    await vi.waitFor(() => expect(requests.map(({method}) => method)).toContain('messages.sendVote'));
    return requests.find(({method}) => method === 'messages.sendVote').params.options.map(labelOfBytes);
  };

  const votes = () => requests.filter(({method}) => method === 'messages.sendVote').map(({params}) => params.options.map(labelOfBytes));
  return {bubble, receiveUpdate, tick, vote, votes};
}

test.each([
  ['above', 'First'],
  ['below', 'Last']
])('a tick stays on its answer when one %s it is deleted, and the vote goes to it', async(_, deleted) => {
  const {bubble, receiveUpdate, tick, vote} = await openPoll();
  tick('Alice');
  await vi.waitFor(() => expect(ticked(bubble)).toEqual(['Alice']));

  receiveUpdate(pollWithAnswers(POLL.answers.filter((answer) => answer.text.text !== deleted)));
  await vi.waitFor(() => expect(shown(bubble)).not.toContain(deleted));

  expect(ticked(bubble)).toEqual(['Alice']);
  expect(await vote()).toEqual(['Alice']);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

test('the tick of a deleted answer goes with it, and does not come back on another answer given its bytes', async() => {
  const {bubble, receiveUpdate, tick} = await openPoll();
  tick('Nobody');
  tick('Alice');
  await vi.waitFor(() => expect(ticked(bubble)).toEqual(['Nobody', 'Alice']));

  const withoutAlice = POLL.answers.filter((answer) => answer.text.text !== 'Alice');
  receiveUpdate(pollWithAnswers(withoutAlice));
  await vi.waitFor(() => expect(shown(bubble)).not.toContain('Alice'));
  expect(ticked(bubble)).toEqual(['Nobody']);

  receiveUpdate(pollWithAnswers([...withoutAlice, addedAnswer('Replacement', 3)]));
  await vi.waitFor(() => expect(shown(bubble)).toContain('Replacement'));
  expect(ticked(bubble)).toEqual(['Nobody']);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

test.each([
  ['several answers', POLL],
  ['one answer', SINGLE_POLL]
])('a press on the row of a deleted answer, fading out, is nobody\'s (%s)', async(_, poll) => {
  const {bubble, receiveUpdate, votes} = await openPoll(poll);

  receiveUpdate(pollWithAnswers(poll.answers.filter((answer) => answer.text.text !== 'First'), poll));
  await vi.waitFor(() => expect(fadingRow(bubble, 'First')).toBeTruthy());
  click(fadingRow(bubble, 'First').querySelector('.' + pollStyles.clickableArea));
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(ticked(bubble)).toEqual([]);
  expect(votes()).toEqual([]);
}, LOAD_CHAT_BUBBLES_TIMEOUT);
