import '@helpers/peerIdPolyfill';
import {AppChatsManager} from '@appManagers/appChatsManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import noop from '@helpers/noop';
import {makeUser, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import type {Chat, EmojiStatus, User, UserProfilePhoto} from '@layer';

const photo = (photo_id: string) => ({_: 'userProfilePhoto', pFlags: {}, photo_id, dc_id: 2}) as UserProfilePhoto.userProfilePhoto;
const status = (document_id: string) => ({_: 'emojiStatus', pFlags: {}, document_id}) as EmojiStatus.emojiStatus;

describe('a short (min) user of a history over the one known', () => {
  const USER_ID = 10 as UserId;
  const PEER_ID = USER_ID.toPeerId(false);

  function setup(known: Partial<User.user>) {
    const {manager, dispatchEvent} = makeUserSavingManager();
    Object.assign(manager as any, {
      appStoriesManager: {saveApiPeerStories: noop},
      appProfileManager: {reloadCachedFullUser: noop}
    });
    manager.saveApiUser({...makeUser(USER_ID, 'Anna'), access_hash: 'full', photo: photo('1'), ...known});
    dispatchEvent.mockClear();
    const seeMin = (fields: Partial<User.user>) => {
      manager.saveApiUser({...makeUser(USER_ID, 'Anna'), access_hash: 'cut', photo: photo('1'), ...fields, pFlags: {min: true, ...fields.pFlags}});
      return manager.getUser(USER_ID) as User.user;
    };
    const events = () => dispatchEvent.mock.calls.map(([name]) => name);
    return {seeMin, events, dispatchEvent};
  }

  test('changes the badges, and leaves what is the viewer\'s own: the name, the phone, the hash', () => {
    const {seeMin, dispatchEvent} = setup({phone: '15550001', username: 'anna', pFlags: {contact: true}});
    const user = seeMin({first_name: 'Not Anna', emoji_status: status('7'), pFlags: {premium: true}});
    expect(user).toMatchObject({first_name: 'Anna', phone: '15550001', username: 'anna', access_hash: 'full', emoji_status: {document_id: '7'}});
    expect(user.pFlags).toEqual({contact: true, premium: true});
    expect(dispatchEvent).toHaveBeenCalledWith('peer_title_edit', {peerId: PEER_ID});

    expect(seeMin({}).emoji_status).toBeUndefined();
  });

  test('leaves the photo the viewer has set for a contact', () => {
    const {seeMin, events} = setup({pFlags: {contact: true}});
    const user = seeMin({photo: photo('2'), pFlags: {apply_min_photo: true}});
    expect((user.photo as UserProfilePhoto.userProfilePhoto).photo_id).toBe('1');
    expect(events()).not.toContain('avatar_update');
  });

  test('brings its photo when both say the photo may be taken', () => {
    const {seeMin, events} = setup({pFlags: {apply_min_photo: true}});
    expect((seeMin({photo: photo('2')}).photo as UserProfilePhoto.userProfilePhoto).photo_id).toBe('1');
    expect(events()).not.toContain('avatar_update');

    expect((seeMin({photo: photo('2'), pFlags: {apply_min_photo: true}}).photo as UserProfilePhoto.userProfilePhoto).photo_id).toBe('2');
    expect(events()).toContain('avatar_update');
  });

  test('renames and re-photographs one known only as short', () => {
    const {seeMin} = setup({pFlags: {min: true}});
    const user = seeMin({first_name: 'Ann', photo: photo('2')});
    expect(user).toMatchObject({first_name: 'Ann', access_hash: 'full', photo: {photo_id: '2'}, pFlags: {min: true}});
  });

  test('redraws the name when only the verification by a bot is another', () => {
    const {seeMin, dispatchEvent} = setup({});
    seeMin({bot_verification_icon: '5'});
    expect(dispatchEvent).toHaveBeenCalledWith('peer_title_edit', {peerId: PEER_ID});
  });

  test('that says nothing new is not announced', () => {
    const {seeMin, events} = setup({});
    seeMin({});
    expect(events()).toEqual([]);
  });
});

describe('a short (min) channel over the one known', () => {
  const id = 9 as ChatId;

  function setup(known: Chat.channel) {
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
    const manager = new AppChatsManager();
    const dispatchEvent = vi.fn(), processLocalUpdate = vi.fn();
    Object.assign(manager as any, {
      chats: {[id]: {...known}},
      storage: {set: vi.fn()},
      peersStorage: {isPeerNeeded: () => false},
      appUsersManager: {setUsernameToCache: () => false},
      appStoriesManager: {saveApiPeerStories: noop},
      timeManager: {getServerTimeOffset: () => 0},
      apiUpdatesManager: {processLocalUpdate},
      rootScope: {dispatchEvent}
    });
    return {manager, dispatchEvent, processLocalUpdate};
  }

  test('changes the title, the address, the photo and the badges, and leaves rights and membership', () => {
    const known = {
      _: 'channel', id, title: 'Old', access_hash: 'full', username: 'chan', participants_count: 5,
      admin_rights: {_: 'chatAdminRights', pFlags: {post_messages: true}},
      photo: {_: 'chatPhoto', pFlags: {}, photo_id: '1', dc_id: 2},
      pFlags: {broadcast: true, creator: true}
    } as any as Chat.channel;
    const {manager, dispatchEvent} = setup(known);

    manager.saveApiChats([{
      _: 'channel', id, title: 'New', username: 'newchan', access_hash: 'cut', photo: {_: 'chatPhotoEmpty'}, date: 0,
      pFlags: {min: true, broadcast: true, left: true, verified: true}
    } as any as Chat.channel]);

    const chat = manager.getChat(id) as Chat.channel;
    expect(chat).toMatchObject({title: 'New', access_hash: 'full', username: 'newchan', participants_count: 5, admin_rights: known.admin_rights});
    expect(chat.pFlags).toEqual({broadcast: true, creator: true, verified: true});
    expect(chat.photo).toBeUndefined();
    const events = dispatchEvent.mock.calls.map(([name]) => name);
    expect(events).toEqual(expect.arrayContaining(['chat_update', 'avatar_update', 'peer_title_edit']));
    expect(events).not.toContain('chat_participation');
  });

  test('one known by a forward alone is closed once the server refuses it, and is not asked for again', () => {
    const {manager, processLocalUpdate} = setup({
      _: 'channel', id, title: 'Closed', access_hash: 'cut', photo: {_: 'chatPhotoEmpty'}, date: 0, pFlags: {min: true, broadcast: true}
    });

    manager.forbidChannel(id);

    expect(manager.getChat(id)).toMatchObject({_: 'channelForbidden', title: 'Closed'});
    expect(manager.isInChat(id)).toBe(false);
    expect(processLocalUpdate).toHaveBeenCalledWith({_: 'updateChannel', channel_id: id});
  });
});
