import {ABOUT_CHAT, ABOUT_USER, INVITE_LINK, LINES, knownChannels, knownUsers} from '@lib/debug/langShotsAnonymize';

/**
 * The test servers answer 500 (RPC_CALL_FAIL) for whole channels at times, and the app asks again for good. The walks'
 * own group and channel hold nothing of the server's worth waiting for, so such an answer is made up here.
 */
const ADMIN_RIGHTS = {
  _: 'chatAdminRights',
  pFlags: Object.fromEntries([
    'change_info', 'post_messages', 'edit_messages', 'delete_messages', 'ban_users', 'invite_users', 'pin_messages',
    'add_admins', 'manage_call', 'other', 'manage_topics', 'post_stories', 'edit_stories', 'delete_stories'
  ].map((right) => [right, true]))
};
const NOTIFY = () => ({_: 'peerNotifySettings', pFlags: {}});
const DATE = Math.floor(Date.now() / 1000) - 6 * 86400;

const ARCHIVED = {
  _: 'channel', pFlags: {broadcast: true}, id: 7700000001, access_hash: '1', title: 'Cycling News', photo: {_: 'chatPhotoEmpty'}, date: DATE, participants_count: 24
};

const channelIdOf = (params: any): string | undefined => {
  const of = (peer: any) => peer?.channel_id ?? peer?.peer?.channel_id;
  const id = of(params.channel) ?? of(params.peer) ?? of(params.peers?.[0]) ?? of(params.id?.[0]);
  return id === undefined ? undefined : '' + id;
};

export default function fallbackAnswer(method: string, params: any): any {
  // * a page of dialogs with a failing channel among them never comes: the ones already here are all there are
  if(method === 'messages.getDialogs') {
    if(params.folder_id !== 1) return {_: 'messages.dialogs', dialogs: [], messages: [], chats: [], users: []};
    // * the archive holds a chat, or its row and menu are not on the list
    const peer = {_: 'peerChannel', channel_id: ARCHIVED.id};
    return {
      _: 'messages.dialogs',
      dialogs: [{
        _: 'dialog', pFlags: {}, peer, folder_id: 1, top_message: 1, read_inbox_max_id: 1, read_outbox_max_id: 1, unread_count: 0,
        unread_mentions_count: 0, unread_reactions_count: 0, unread_poll_votes_count: 0, notify_settings: NOTIFY(), pts: 1
      }],
      messages: [{_: 'message', pFlags: {post: true}, id: 1, peer_id: peer, date: DATE, message: LINES[0], views: 24}],
      chats: [structuredClone(ARCHIVED)],
      users: []
    };
  }
  // * an answer has to carry the account's own pts, or it is asked for again: a refusal is taken as it is
  if(method === 'messages.getPeerDialogs') throw {type: 'PEER_ID_INVALID', code: 400};
  if(method === 'users.getFullUser') {
    const user = knownUsers.get('' + params.id?.user_id);
    return user && {
      _: 'users.userFull',
      full_user: {
        _: 'userFull', pFlags: {phone_calls_available: true, video_calls_available: true}, id: user.id, about: ABOUT_USER,
        settings: {_: 'peerSettings', pFlags: {}}, notify_settings: NOTIFY(), common_chats_count: 0
      },
      chats: [],
      users: [structuredClone(user)]
    };
  }

  const id = channelIdOf(params);
  const channel = id && knownChannels.get(id);
  if(!channel) return;
  const self = [...knownUsers.values()].find((user) => user.pFlags?.self);
  const peer = {_: 'peerChannel', channel_id: channel.id};
  const around = () => ({chats: [structuredClone(channel)], users: self ? [structuredClone(self)] : []});
  const created = () => ({
    _: 'messageService',
    pFlags: channel.pFlags?.broadcast ? {out: true, post: true} : {out: true},
    id: 1,
    from_id: channel.pFlags?.broadcast ? undefined as any : {_: 'peerUser', user_id: self?.id},
    peer_id: peer,
    date: DATE,
    action: {_: 'messageActionChannelCreate', title: channel.title}
  });
  const messages = (list: any[]) => ({_: 'messages.channelMessages', pFlags: {}, pts: 1, count: list.length, messages: list, topics: [] as any[], ...around()});
  const creator = () => ({_: 'channelParticipantCreator', user_id: self?.id, admin_rights: ADMIN_RIGHTS});

  switch(method) {
    case 'messages.getHistory':
      return messages(params.offset_id === 1 || params.add_offset > 0 ? [] : [created()]);
    case 'channels.getMessages':
      return messages(params.id.some((message: any) => message.id === 1) ? [created()] : []);
    case 'messages.search':
    case 'messages.getScheduledHistory':
    case 'messages.getReplies':
      return messages([]);
    case 'messages.getSearchCounters':
      return params.filters.map((filter: any) => ({_: 'messages.searchCounter', pFlags: {}, filter, count: 0}));
    case 'channels.getFullChannel':
      return {
        _: 'messages.chatFull',
        full_chat: {
          _: 'channelFull',
          pFlags: {can_view_participants: true, can_set_username: true, can_set_stickers: true, can_delete_channel: true, stargifts_available: true, paid_messages_available: true},
          id: channel.id,
          about: ABOUT_CHAT,
          participants_count: 24,
          admins_count: 1,
          kicked_count: 0,
          banned_count: 0,
          online_count: 5,
          read_inbox_max_id: 1,
          read_outbox_max_id: 1,
          unread_count: 0,
          chat_photo: {_: 'photoEmpty', id: '0'},
          notify_settings: NOTIFY(),
          exported_invite: {
            _: 'chatInviteExported', pFlags: {permanent: true}, link: INVITE_LINK, admin_id: self?.id, date: DATE
          },
          bot_info: [] as any[],
          pts: 1,
          available_reactions: {_: 'chatReactionsAll', pFlags: {allow_custom: true}},
          reactions_limit: 11
        },
        ...around()
      };
    case 'channels.getParticipants':
      return {_: 'channels.channelParticipants', count: 1, participants: /Admins|Recent|Search/.test(params.filter?._) ? [creator()] : [], ...around()};
    case 'channels.getParticipant':
      return {_: 'channels.channelParticipant', participant: creator(), ...around()};
    case 'channels.getSendAs':
      return {_: 'channels.sendAsPeers', peers: [], ...around()};
    case 'stories.getPeerStories':
      return {_: 'stories.peerStories', stories: {_: 'peerStories', pFlags: {}, peer, stories: []}, ...around()};
    case 'stories.getPinnedStories':
    case 'stories.getStoriesArchive':
      return {_: 'stories.stories', count: 0, stories: [], ...around()};
    case 'stories.getAlbums':
      return {_: 'stories.albums', hash: '0', albums: []};
    case 'messages.getExportedChatInvites':
      return {_: 'messages.exportedChatInvites', count: 0, invites: [], users: []};
    case 'messages.getAdminsWithInvites':
      return {_: 'messages.chatAdminsWithInvites', admins: [], users: []};
    case 'messages.getPeerSettings':
      return {_: 'messages.peerSettings', settings: {_: 'peerSettings', pFlags: {}}, ...around()};
    case 'premium.getBoostsStatus':
      return {_: 'premium.boostsStatus', pFlags: {}, level: 1, current_level_boosts: 1, boosts: 2, next_level_boosts: 4, boost_url: 'https://t.me/boost/book_club'};
    case 'premium.getBoostsList':
      return {_: 'premium.boostsList', pFlags: {}, count: 0, boosts: [], users: []};
    case 'payments.getSavedStarGifts':
      return {_: 'payments.savedStarGifts', pFlags: {}, count: 0, gifts: [], ...around()};
    case 'payments.getStarGiftCollections':
      return {_: 'payments.starGiftCollections', collections: []};
    case 'channels.getChannelRecommendations':
      return {_: 'messages.chats', chats: []};
    case 'updates.getChannelDifference':
      return {_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: params.pts || 1, timeout: 300};
    case 'messages.getMessagesReactions':
      return {_: 'updates', updates: [], ...around(), date: DATE, seq: 0};
  }
}
