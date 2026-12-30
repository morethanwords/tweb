// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import outputPeer from '@/tests/helpers/outputPeer';
import loadServiceText from '@/tests/helpers/serviceText';
import {video} from '@/tests/helpers/richMessages';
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

  let original: Message.message | undefined;

  const managersOf = (myId: PeerId) => ({
    rootScope: {getMyId: async() => myId},
    appMessagesManager: {getMessageByPeer: async() => original, fetchMessageReplyTo: async() => original ?? checklist}
  }) as any as AppManagers;

  beforeAll(async() => {
    service = await loadServiceText(ALICE);
    const {default: rootScope} = await import('@lib/rootScope');
    rootScope.managers = managersOf(service.myId) as any;
  });

  beforeEach(() => {
    original = undefined;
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

  describe('pinned messages', () => {
    const pin = (body: string, fields?: Partial<Message.message>) => {
      original = {
        _: 'message', id: 8, mid: 8, peerId: ALICE, peer_id: outputPeer(ALICE),
        pFlags: {pinned: true}, date: 1, message: body, ...fields
      };
      return {...service.makeMessage({_: 'messageActionPinMessage'}), peerId: original.peerId, reply_to_mid: original.mid};
    };

    it.each([
      ['Meet at the main gate', 'Meet at the main gate'],
      ['Meet at the main gate!', 'Meet at the main…'],
      ['Meet at 9 with 👩‍💻 in room 3', 'Meet at 9 with …'],
      ['لقاؤنا عند المدخل الرئيسي غدًا', 'لقاؤنا عند المدخ…']
    ])('links to a short quote of "%s"', async(body, quote) => {
      const message = pin(body);
      const element = await service.wrapMessageActionTextNew({message});
      const link = element.querySelector<HTMLElement>('[data-saved-from="2_8"]');
      expect(link?.dir).toBe('auto');
      expect(link?.textContent).toBe(quote);
      expect(await service.wrapMessageActionTextNew({message, plain: true})).toBe(`Alice pinned "${quote}"`);
    });

    it('keeps a spoiler closed up to the cut, leaving the ellipsis outside', async() => {
      const message = pin('Meeting at hidden address', {entities: [{_: 'messageEntitySpoiler', offset: 11, length: 14}]});
      const plain = await service.wrapMessageActionTextNew({message, plain: true});
      expect(plain).toMatch(/^Alice pinned "Meeting at .{5}…"$/);
      expect(plain).not.toContain('hidde');
    });

    it('keeps the digits hidden when the cut falls inside a login code', async() => {
      const message = pin('Login code: 12345. Do not share it.', {peerId: SERVICE_PEER_ID, fromId: SERVICE_PEER_ID});
      const plain = await service.wrapMessageActionTextNew({message, plain: true});
      expect(plain).toContain('Login code: ');
      expect(plain).not.toContain('1234');
    });

    const geo = {_: 'geoPoint', lat: 51, long: 1, access_hash: 1} as const;
    it.each([
      [{_: 'messageMediaPhoto', pFlags: {}}, 'a photo'],
      [{_: 'messageMediaContact', phone_number: '123', first_name: 'Bob', last_name: '', vcard: '', user_id: 3}, 'a contact'],
      [{_: 'messageMediaGeo', geo}, 'a map'],
      [{_: 'messageMediaVenue', geo, title: 'Cafe', address: 'Park', provider: '', venue_id: '', venue_type: ''}, 'a map'],
      [{_: 'messageMediaGeoLive', geo, period: 900}, 'a live location']
    ] as const)('links to %s without quoting its contents', async(media, label) => {
      const message = pin(media._ === 'messageMediaPhoto' ? 'Meet at the main entrance on Tuesday' : '', {media});
      const element = await service.wrapMessageActionTextNew({message});
      expect(element.querySelector('[data-saved-from="2_8"]')?.textContent).toBe(label);
      expect(await service.wrapMessageActionTextNew({message, plain: true})).toBe(`Alice pinned ${label}`);
    });

    it.each([
      ['video', 'a video', undefined],
      ['video', 'a video', '5'],
      ['pdf', 'a file', '5'],
      ['audio', 'an audio file', undefined],
      ['voice', 'a voice message', undefined],
      ['round', 'a video message', undefined],
      ['gif', 'a GIF', undefined],
      ['sticker', 'a sticker', undefined]
    ])('links to %s without quoting its name or caption, label %s, album %s', async(type, label, grouped_id) => {
      const media = {_: 'messageMediaDocument', pFlags: {}, document: {...video, type, file_name: 'trip.pdf'}} as const;
      const message = pin('Meet at the main entrance on Tuesday', {grouped_id, media});
      const element = await service.wrapMessageActionTextNew({message});
      expect(element.querySelector('[data-saved-from="2_8"]')?.textContent).toBe(label);
      expect(await service.wrapMessageActionTextNew({message, plain: true})).toBe(`Alice pinned ${label}`);
    });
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
