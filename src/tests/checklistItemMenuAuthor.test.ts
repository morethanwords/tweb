import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import Chat from '@components/chat/chat';
import rootScope from '@lib/rootScope';
import type {Message, MessageMedia} from '@layer';

// The menu of one item of a checklist offers to tick it to whoever may: anyone when the checklist lets others
// complete its items, otherwise the one who made it - found by comparing the message's author with the account's id.

const ME = (1).toPeerId(false);

async function menuTexts(othersCanComplete: boolean, fromId: PeerId, extra: Partial<Message.message> = {}, isMegagroup = false) {
  rootScope.myId = ME;

  const message = {
    _: 'message',
    mid: 10,
    peerId: (2).toPeerId(true),
    fromId,
    date: 0,
    message: '',
    pFlags: {},
    ...extra,
    media: {
      _: 'messageMediaToDo',
      todo: {
        _: 'todoList',
        pFlags: othersCanComplete ? {others_can_complete: true} : {},
        title: {_: 'textWithEntities', text: 'List', entities: []},
        list: [{_: 'todoItem', id: 1, title: {_: 'textWithEntities', text: 'one', entities: []}}]
      },
      completions: []
    }
  } as any as Message.message;

  // * the manager proxy of a tab answers any property with a function that asks the worker
  const managers = {
    appMessagesManager: {canEditMessage: async() => false},
    rootScope: {myId: () => Promise.resolve(ME)}
  } as any;
  const menu = Object.assign(new ChatContextMenu(Object.assign(Object.create(Chat.prototype), {isMegagroup}), managers), {
    message,
    checklistItem: {item: (message.media as MessageMedia.messageMediaToDo).todo.list[0], completion: undefined}
  }) as any;

  const element: HTMLElement = await menu.createChecklistItemSubmenu({middleware: () => true});
  return element.textContent;
}

test('the author of a checklist ticks its items', async() => {
  expect(await menuTexts(false, ME)).toContain('ChecklistCheck');
});

test('someone else cannot tick the items of a checklist that does not let them', async() => {
  expect(await menuTexts(false, (3).toPeerId(false))).not.toContain('ChecklistCheck');
});

test('anyone ticks the items of a checklist that lets others', async() => {
  expect(await menuTexts(true, (3).toPeerId(false))).toContain('ChecklistCheck');
});

// * whether or not others may complete the checklist
test.each([false, true])('a forward of a checklist is read-only for the one who forwarded it (others can: %s)', async(othersCanComplete) => {
  expect(await menuTexts(othersCanComplete, ME, {fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 0}})).not.toContain('ChecklistCheck');
});

test.each([false, true])('a checklist not delivered yet cannot be ticked (others can: %s)', async(othersCanComplete) => {
  expect(await menuTexts(othersCanComplete, ME, {pFlags: {is_outgoing: true}})).not.toContain('ChecklistCheck');
  expect(await menuTexts(othersCanComplete, ME, {pFlags: {is_scheduled: true}})).not.toContain('ChecklistCheck');
});

test('a checklist sent as a channel or anonymously in a supergroup is its sender\'s', async() => {
  const channel = (-100).toPeerId(true);
  expect(await menuTexts(false, channel, {pFlags: {out: true}}, true)).toContain('ChecklistCheck');
  expect(await menuTexts(false, channel, {}, true)).not.toContain('ChecklistCheck');
});
