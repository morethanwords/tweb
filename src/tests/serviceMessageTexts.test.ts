// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import loadServiceText from '@/tests/helpers/serviceText';
import type {AppManagers} from '@lib/managers';
import type {Message, MessageAction} from '@layer';

const ALICE = 2 as PeerId;
const BOB = 3 as PeerId;
const GROUP = -100 as PeerId;

const NAMES: Record<number, string> = {1: 'Me', [ALICE]: 'Alice', [BOB]: 'Bob', [GROUP]: 'Group'};

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async({peerId}: {peerId: PeerId}) => NAMES[peerId]}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: (): undefined => undefined}}));

const checklist = {
  _: 'message',
  media: {_: 'messageMediaToDo', todo: {_: 'todoList', pFlags: {}, title: {_: 'textWithEntities', text: 'Trip', entities: []}, list: []}}
} as any as Message.message;

describe('service message texts', () => {
  let service: Awaited<ReturnType<typeof loadServiceText>>;

  const managersOf = (myId: PeerId) => ({
    rootScope: {getMyId: async() => myId},
    appMessagesManager: {fetchMessageReplyTo: async() => checklist}
  }) as any as AppManagers;

  beforeAll(async() => {
    service = await loadServiceText(ALICE);
    const {default: rootScope} = await import('@lib/rootScope');
    rootScope.managers = managersOf(service.myId) as any;
  });

  const text = (action: MessageAction, {out, managers, ...message}: {
    out?: boolean,
    managers?: AppManagers
  } & Partial<Message.messageService> = {}) => service.wrapMessageActionTextNew({
    message: {...service.makeMessage(action, out), ...message},
    managers,
    plain: true
  });

  it('"You" is the account the message came to, not the open one', async() => {
    const managers = managersOf(BOB);
    const action: MessageAction = {_: 'messageActionChatCreate', title: 'Group', users: []};

    expect(await text(action, {fromId: BOB, managers})).toBe('You created the group');
    expect(await text(action, {fromId: service.myId, managers})).toBe('Me created the group');
  });

  it('a supergroup is created as a group, a channel as a channel', async() => {
    const action: MessageAction = {_: 'messageActionChannelCreate', title: 'Group'};
    expect(await text(action, {peerId: GROUP, fromId: ALICE})).toBe('Alice created the group');
    expect(await text(action, {peerId: GROUP, fromId: service.myId})).toBe('You created the group');
    expect(await text(action, {peerId: GROUP, fromId: GROUP, pFlags: {post: true}})).toBe('Channel created');
  });

  it('an invitation to a video chat names everybody invited', async() => {
    const invite = (...users: PeerId[]): MessageAction => ({
      _: 'messageActionInviteToGroupCall',
      call: {_: 'inputGroupCall', id: 1, access_hash: 1},
      users: users.map((peerId) => peerId.toUserId())
    });
    expect(await text(invite(BOB), {peerId: GROUP})).toContain('Alice invited Bob to the');
    expect(await text(invite(service.myId), {peerId: GROUP})).toContain('Alice invited you to the');
    const several = await text(invite(ALICE, BOB), {peerId: GROUP, out: true});
    expect(several).toContain('You invited');
    expect(several).toContain('Alice');
    expect(several).toContain('Bob');
  });

  it('a gift code bought by me is not one I received', async() => {
    const gift: MessageAction = {
      _: 'messageActionGiftCode',
      pFlags: {},
      days: 90,
      slug: 'a',
      currency: 'USD',
      amount: 1000
    };
    expect(await text(gift, {out: true})).toMatch(/^You have sent a gift/);
    expect(await text(gift)).toMatch(/^Alice sent you a gift/);
  });

  it('the tasks added to a checklist are still named once the language has changed', async() => {
    const action: MessageAction = {
      _: 'messageActionTodoAppendTasks',
      list: ['Taxi', 'Hotel'].map((text, id) => ({_: 'todoItem', id, title: {_: 'textWithEntities', text, entities: []}}))
    };
    const element = await service.wrapMessageActionTextNew({message: service.makeMessage(action, true)}) as HTMLElement;
    const {default: I18n} = await import('@lib/langPack');
    const shown = [element, ...element.querySelectorAll<HTMLElement>('.i18n')].find((el) => I18n.weakMap.has(el))!;
    I18n.weakMap.get(shown)!.update();
    expect(element.textContent).toContain('Taxi');
  });
});
