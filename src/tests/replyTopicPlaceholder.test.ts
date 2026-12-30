// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import I18n from '@lib/langPack';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {layoutChat, makeLayoutComposer} from '@/tests/helpers/composerLayout';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

test.each([
  {rtl: false, general: 'General'},
  {rtl: true, general: 'General'},
  {rtl: false, general: undefined}
])('All messages names the topic of the reply until it is cancelled (RTL: $rtl, General: $general)', async({rtl, general}) => {
  installLocalStrings();
  I18n.forceRTL(rtl);
  onTestFinished(() => I18n.forceRTL(undefined));
  const title = rtl ? 'رحلات' : 'Travel';
  const {peerId, mid} = makeChannelIds();
  const topics = new Map([[mid(25), {title}]]);
  if(general) topics.set(mid(1), {title: general});
  const defaultHint = general ? 'Message in General' : 'Message';
  const message = {
    _: 'message', peerId, mid: mid(100),
    reply_to: {_: 'messageReplyHeader', reply_to_msg_id: mid(25), pFlags: {forum_topic: true}}
  };
  const placeholder = new I18n.IntlElement({key: 'Message'}).element;
  const input = makeLayoutComposer({
    chat: layoutChat({peerId, isForum: true, isAllMessagesForum: true, getMessage: (id: number) => id === message.mid ? message : undefined}),
    managers: makeAnsweringManagers({
      'dialogsStorage.getForumTopic': (peer: PeerId, id: number) => peer === peerId ? topics.get(id) : undefined
    }),
    richMessageInput: {field: {placeholder}},
    placeholderParamsMiddlewareHelper: {clean: vi.fn()},
    inputState: {set: vi.fn()}, updateEphemeralComposer: vi.fn(), center: vi.fn()
  });
  input.updateMessageInputPlaceholder(await input.getPlaceholderParams());
  expect(placeholder.textContent).toBe(defaultHint);
  input.setReplyTo(input.getChatInputReplyToFromMessage(message));
  await Promise.resolve();
  expect(placeholder.textContent).toBe(`Message in ${title}`);
  expect(placeholder.querySelector('span[dir="auto"]')?.textContent).toBe(title);

  input.replyKeyboard = {getPlaceholder: () => 'Pick one'};
  input.updateKeyboardPlaceholder();
  expect(placeholder.textContent).toBe('Pick one');
  input.replyKeyboard = undefined;
  input.updateKeyboardPlaceholder();
  await Promise.resolve();
  expect(placeholder.textContent).toBe(`Message in ${title}`);
  input.setReplyTo();
  expect(placeholder.textContent).toBe(defaultHint);

  input.setReplyTo({replyToMsgId: message.mid});
  input.chat.peerId = (78 as ChatId).toPeerId(true);
  input.updateMessageInputPlaceholder({key: 'Message'});
  await Promise.resolve();
  expect(placeholder.textContent).toBe('Message');
});
