// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';

/** The attach menu's items, as the composer builds them; the rest of the composer, built after them, is left out */
function getAttachMenuButtons(chat: {isBroadcast: boolean, isMonoforum: boolean}) {
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: ChatType.Chat, peerId: (100 as ChatId).toPeerId(true), ...chat},
    excludeParts: {reply: true, emoticons: true, mentionButton: true, scheduled: true, replyMarkup: true, botCommands: true},
    listenerSetter: new ListenerSetter(),
    mountMessageInput: () => {},
    richMessageInput: {toolbar: {createPremiumIndicator: () => document.createElement('span')}}
  });
  const itemsAreBuilt = 'the items are built';
  Object.defineProperty(host, 'attachMenu', {set: () => {throw new Error(itemsAreBuilt);}});
  expect(() => host.constructPeerHelpers()).toThrow(itemsAreBuilt);
  return host.attachMenuButtons as {text?: string, verify: () => unknown}[];
}

test.each([
  ['a group', {isBroadcast: false, isMonoforum: false}, true],
  ['a channel', {isBroadcast: true, isMonoforum: false}, false],
  ['a channel\'s direct messages', {isBroadcast: false, isMonoforum: true}, false]
])('a checklist in %s: offered or not', (_, chat, offered) => {
  const checklist = getAttachMenuButtons(chat).find(({text}) => text === 'Checklist')!;
  expect(checklist.verify()).toBe(offered);
});
