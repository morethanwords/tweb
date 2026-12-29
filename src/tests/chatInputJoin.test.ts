// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import type {Chat} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

function setup({
  flags = {},
  threadId = 42,
  isMonoforum = false,
  peerId = (-100).toPeerId()
}: {
  flags?: Chat.channel['pFlags'],
  threadId?: number,
  isMonoforum?: boolean,
  peerId?: PeerId
} = {}) {
  const peer = {
    _: 'channel',
    pFlags: {megagroup: true, forum: true, left: true, ...flags}
  } as Chat.channel;
  const chat = {
    peer,
    peerId,
    threadId: threadId as number | undefined,
    isForum: !!peer.pFlags.forum,
    get isForumTopic() {return !!(this.isForum && this.threadId);},
    isMonoforum,
    type: ChatType.Chat,
    isStartButtonNeeded: async() => false
  };
  const controlContainer = document.createElement('div');
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat,
    controlContainer
  }) as ChatInput;
  return {input, chat, peer, controlContainer};
}

test.each([1, 42])('shows Join in forum topic %s when membership is optional for sending', async(threadId) => {
  const {input, controlContainer} = setup({threadId});
  expect(input.getJoinButtonType()).toBe('join');
  expect(await input.getNeededFakeContainer()).toBe(controlContainer);
});

test('restores the composer after joining a forum topic and offers Join after leaving', async() => {
  const {input, peer, controlContainer} = setup();
  expect(await input.getNeededFakeContainer()).toBe(controlContainer);

  delete peer.pFlags.left;
  expect(input.getJoinButtonType()).toBeUndefined();
  expect(await input.getNeededFakeContainer()).toBeUndefined();

  peer.pFlags.left = true;
  expect(input.getJoinButtonType()).toBe('join');
  expect(await input.getNeededFakeContainer()).toBe(controlContainer);
});

describe('a message being edited', () => {
  const blockedBot = () => {
    const made = setup({peerId: (100).toPeerId(), threadId: 0});
    Object.assign(made.chat, {isForum: false, isUserBlocked: true, isStartButtonNeeded: async() => true});
    return made;
  };

  test.each([
    ['Join', () => setup()],
    ['Unblock and Start of a blocked bot', blockedBot]
  ] as const)('has the field in place of %s, which is back after', async(_, make) => {
    const {input, controlContainer} = make();
    input.canSendPlain = () => true;
    input.editMsgId = 5;
    expect(await input.getNeededFakeContainer()).toBeUndefined();
    // * a double click on another message would take the typed edit away
    expect(input.canTypePlain()).toBe(true);
    expect(input.canReplyByGesture()).toBe(false);
    expect(input.isEditInPlaceOfButton).toBe(true);
    input.editMsgId = undefined;
    expect(input.isEditInPlaceOfButton).toBe(false);
    expect(await input.getNeededFakeContainer()).toBe(controlContainer);
  });

  test('can give way to a reply where the field is there without it', async() => {
    const {input} = setup({flags: {forum: undefined}});
    input.canSendPlain = () => true;
    input.editMsgId = 5;
    await input.getNeededFakeContainer();
    expect(input.canReplyByGesture()).toBe(true);
    expect(input.isEditInPlaceOfButton).toBe(false);
  });

  test('has it too when the edit begins while what stands there is being asked', async() => {
    const {input} = setup();
    const needed = input.getNeededFakeContainer();
    input.editMsgId = 5;
    expect(await needed).toBeUndefined();
  });

  test.each([
    ['the list of pinned messages', {type: ChatType.Pinned}],
    ['another chat\'s messages in Saved Messages', {type: ChatType.Saved}],
    ['a chat that takes messages from Premium users only', {peerId: (100).toPeerId(), isPremiumRequired: true}]
  ])('has no field in %s', async(_, fields) => {
    const {input, chat, controlContainer} = setup();
    Object.assign(chat, fields);
    input.editMsgId = 5;
    expect(await input.getNeededFakeContainer()).toBe(controlContainer);
  });
});

test('a selection begun while the plate is being asked for keeps its own', async() => {
  const {input, chat} = setup();
  const fakeSelectionWrapper = document.createElement('div');
  const _center = vi.fn();
  Object.assign(input, {fakeSelectionWrapper, _center});

  const centered = input.center();
  Object.assign(chat, {selection: {isSelecting: true}});
  await centered;

  expect(_center).toHaveBeenCalledWith(fakeSelectionWrapper, false);
});

test('keeps the join request action in a forum topic', async() => {
  const {input, controlContainer} = setup({flags: {join_request: true}});
  expect(input.getJoinButtonType()).toBe('request');
  expect(await input.getNeededFakeContainer()).toBe(controlContainer);
});

test('keeps Join when a forum requires membership to send', () => {
  expect(setup({flags: {join_to_send: true}}).input.getJoinButtonType()).toBe('join');
});

test.each([true, false])('keeps Join at the group root (forum: %s)', (forum) => {
  const {input, chat} = setup({flags: {forum: forum || undefined}});
  chat.threadId = undefined;
  expect(input.getJoinButtonType()).toBe('join');
});

test.each([undefined, true] as const)('keeps the composer for channel comments that allow non-members to send (join by request: %s)', async(join_request) => {
  const {input} = setup({flags: {forum: undefined, join_request}});
  expect(input.getJoinButtonType()).toBeUndefined();
  expect(await input.getNeededFakeContainer()).toBeUndefined();
});

test.each([
  {flags: {forum: undefined, join_to_send: true}, expected: 'join'},
  {flags: {forum: undefined, join_to_send: true, join_request: true}, expected: 'request'}
] as const)('keeps $expected for channel comments requiring membership', ({flags, expected}) => {
  expect(setup({flags}).input.getJoinButtonType()).toBe(expected);
});

test('does not offer Join to an existing member', () => {
  expect(setup({flags: {left: undefined}}).input.getJoinButtonType()).toBeUndefined();
});

test('keeps broadcast channels on their separate control path', () => {
  expect(setup({flags: {broadcast: true, forum: undefined}}).input.getJoinButtonType()).toBeUndefined();
});

test('does not offer group membership controls in monoforums or user chats', () => {
  expect(setup({isMonoforum: true}).input.getJoinButtonType()).toBeUndefined();
  expect(setup({peerId: (100).toPeerId()}).input.getJoinButtonType()).toBeUndefined();
});

test('the field under Join stays out of reach while messages are selected over it, and is back once joined', async() => {
  const {input, chat, peer} = setup();
  const make = () => document.createElement('div');
  const host = Object.assign(input as any, {
    rowsWrapper: make(),
    rowsWrapperWrapper: make(),
    inputContainer: make(),
    fakeRowsWrapper: make(),
    fakeSelectionWrapper: make()
  });
  await input.center();
  expect(host.rowsWrapper.inert).toBe(true);

  Object.assign(chat, {selection: {isSelecting: true}});
  await input.center();
  expect(host.fakeWrapperTo).toBe(host.fakeSelectionWrapper);
  expect(host.rowsWrapper.inert).toBe(true);

  Object.assign(chat, {selection: {isSelecting: false}});
  delete peer.pFlags.left;
  await input.center();
  expect(host.rowsWrapper.inert).toBe(false);
});
