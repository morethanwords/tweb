import '@helpers/peerIdPolyfill';
import {getQuickReaction} from '@components/chat/quickReaction';
import {custom, fire, heart, like, paid} from '@/tests/helpers/reactions';
import type {Message, Reaction} from '@layer';

const message = {_: 'message', mid: 1, peerId: -5, pFlags: {}} as any as Message.message;

function ask(reactions: Reaction[], chosen: unknown, onlyChosen?: boolean) {
  return getQuickReaction({
    appMessagesManager: {getGroupsFirstMessage: async() => message},
    appReactionsManager: {
      getAvailableReactionsByMessage: async() => ({type: 'chatReactionsSome', reactions}),
      getQuickReaction: async() => chosen
    }
  } as any, message, onlyChosen).then((quickReaction) => quickReaction?.reaction);
}

const chosenFire = {_: 'availableReaction', reaction: '🔥', pFlags: {}};

test('the chosen reaction is the quick one wherever it is allowed, not the first of the chat', async() => {
  expect(await ask([paid, heart, like, fire], chosenFire)).toEqual(fire);
  expect(await ask([heart, custom('5')], custom('5'), true)).toEqual(custom('5'));
});

test('is never one of stars, whatever the settings say', async() => {
  expect(await ask([paid, heart], paid, true)).toBeUndefined();
});

test('where it is not allowed a double tap puts none, and the button shows the first one', async() => {
  expect(await ask([paid, heart, like], chosenFire, true)).toBeUndefined();
  expect(await ask([paid, heart, like], chosenFire)).toEqual(heart);
});
