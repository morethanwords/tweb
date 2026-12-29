// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import ListenerSetter from '@helpers/listenerSetter';
import type {Message} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/peerTitle', () => ({default: class {element = document.createElement('span');}}));

const PEER_ID = (2).toPeerId(false);
const OTHER_PEER_ID = (3).toPeerId(false);

function setup() {
  const message = {_: 'message', pFlags: {}, mid: 10, peerId: OTHER_PEER_ID, fromId: OTHER_PEER_ID, message: 'Hello world'} as unknown as Message.message;
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: PEER_ID, bubbles: {canForward: () => true}},
    managers: {appMessagesManager: {getMessageByPeer: async() => message}},
    listenerSetter: new ListenerSetter(),
    replyElements: {},
    createButtonIcon: () => document.createElement('button'),
    createReplyLineHover: (): undefined => undefined,
    onHelperCancelByUser: () => input.setReplyTo(),
    setTopInfo: vi.fn(),
    setCurrentHover: vi.fn(),
    saveDraftDebounced: vi.fn(),
    updateEphemeralComposer: vi.fn(),
    updateKeyboardPlaceholder: vi.fn(),
    center: vi.fn()
  }) as any;
  input.constructReplyElements();
  input.setReplyTo({replyToMsgId: 10, replyToPeerId: OTHER_PEER_ID, replyToQuote: {text: 'world', entities: [], offset: 6}});
  const press = () => input.replyElements.doNotQuote.onClick(new MouseEvent('click'));
  return {input, press};
}

test('Do Not Quote takes the quote off and keeps the reply, its plate shown anew without the quote', async() => {
  const {input, press} = setup();
  press();
  // * at once: the message may be sent before the reply is set anew
  expect(input.replyToQuote).toBeUndefined();
  await vi.waitFor(() => expect(input.setTopInfo).toHaveBeenCalled());

  expect(input.getReplyTo()).toMatchObject({replyToMsgId: 10, replyToPeerId: OTHER_PEER_ID});
  expect(input.setTopInfo).toHaveBeenCalledOnce();
  expect(input.setTopInfo.mock.calls[0][0]).toMatchObject({type: 'reply', quote: undefined});
  expect(input.replyElements.doNotQuote.element.classList.contains('hide')).toBe(true);
  expect(input.replyElements.doNotReply.element.classList.contains('hide')).toBe(false);
});

test('the quote does not come back when the link\'s preview shown over the reply is closed', async() => {
  const {input, press} = setup();
  const withQuote = vi.fn();
  delete input.setTopInfo;
  Object.assign(input, {helperType: 'reply', helperFunc: withQuote, willSendWebPage: {_: 'webPage'}});
  press();
  await vi.waitFor(() => expect(input.replyToQuote).toBeUndefined());
  await vi.waitFor(() => expect(input.saveDraftDebounced).toHaveBeenCalled());

  input.setTopInfo = vi.fn();
  // * as `onHelperCancel` does when it takes the preview away
  input.willSendWebPage = null;
  await input.helperFunc();
  expect(withQuote).not.toHaveBeenCalled();
  expect(input.setTopInfo.mock.lastCall[0]).toMatchObject({type: 'reply', quote: undefined});
  expect(input.getReplyTo()).toMatchObject({replyToMsgId: 10, replyToQuote: undefined});
});

test('a reply chosen while the link\'s preview is shown is not lost when the preview is closed', async() => {
  const {input} = setup();
  delete input.setTopInfo;
  input.setReplyTo();
  Object.assign(input, {willSendWebPage: {_: 'webPage'}});
  await input.initMessageReply({replyToMsgId: 10, replyToPeerId: OTHER_PEER_ID});
  expect(input.helperType).toBe('reply');
  // * the plate is still the preview, and so is its menu
  expect(input.setCurrentHover).not.toHaveBeenCalled();

  input.setTopInfo = vi.fn();
  // * as `onHelperCancel` does when it takes the preview away
  input.willSendWebPage = null;
  await input.helperFunc();
  expect(input.setTopInfo.mock.lastCall[0]).toMatchObject({type: 'reply'});
  expect(input.getReplyTo()).toMatchObject({replyToMsgId: 10});
});
