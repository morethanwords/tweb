/*
 * A Recent Actions log with every kind of action, and every value an action's text depends on (on or off, set or
 * removed, a member with a username or without), for a log answered in the tab: a real one on the test servers has a
 * handful of kinds at most.
 */

export type AdminLogPeers = {
  channelId: number,
  /** the account itself */
  myId: number,
  /** a user without a username, and one with */
  userId: number,
  usernameUserId: number,
  /** another chat of the account, for a linked chat */
  linkedChannelId: number
};

const ADMIN_RIGHTS = [
  'change_info', 'post_messages', 'edit_messages', 'delete_messages', 'ban_users', 'invite_users', 'pin_messages',
  'add_admins', 'anonymous', 'manage_call', 'other', 'manage_topics', 'post_stories', 'edit_stories', 'delete_stories',
  'manage_direct_messages', 'manage_ranks', 'manage_welcome_messages'
];

const BANNED_RIGHTS = [
  'send_plain', 'send_media', 'invite_users', 'pin_messages', 'manage_topics', 'change_info', 'send_photos',
  'send_videos', 'send_stickers', 'send_gifs', 'send_audios', 'send_docs', 'send_voices', 'send_roundvideos',
  'embed_links', 'send_polls', 'edit_rank'
];

const flags = (names: string[]) => Object.fromEntries(names.map((name) => [name, true]));

export const makeTopic = (channelId: number, userId: number, title: string, date = Math.floor(Date.now() / 1000)) => ({
  _: 'forumTopic',
  pFlags: {},
  id: 7,
  date,
  peer: {_: 'peerChannel', channel_id: channelId},
  title,
  icon_color: 0x6FB9F0,
  top_message: 1,
  read_inbox_max_id: 0,
  read_outbox_max_id: 0,
  unread_count: 0,
  unread_mentions_count: 0,
  unread_reactions_count: 0,
  unread_poll_votes_count: 0,
  from_id: {_: 'peerUser', user_id: userId},
  notify_settings: {_: 'peerNotifySettings', pFlags: {}}
});

export function makeAdminLogEvents({channelId, myId, userId, usernameUserId, linkedChannelId}: AdminLogPeers) {
  const date = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  const peer = {_: 'peerChannel', channel_id: channelId};
  const userPeer = (id: number) => ({_: 'peerUser', user_id: id});
  let messageId = 100;
  const message = (text: string, pinned?: boolean) => ({
    _: 'message',
    pFlags: pinned ? {pinned: true} : {},
    id: ++messageId,
    peer_id: peer,
    from_id: userPeer(myId),
    date,
    message: text,
    entities: [] as any[]
  });
  const invite = (extra: object = {}) => ({
    _: 'chatInviteExported',
    pFlags: {},
    link: 'https://t.me/+LangShotsInvite',
    admin_id: myId,
    date,
    title: 'Friends',
    usage: 3,
    ...extra
  });
  const topic = (title: string, extra: object = {}) => ({...makeTopic(channelId, myId, title, date), ...extra});
  const member = (id: number) => ({_: 'channelParticipant', pFlags: {}, user_id: id, date});
  const restricted = (id: number, rights: string[], left?: boolean) => ({
    _: 'channelParticipantBanned',
    pFlags: left ? {left: true} : {},
    peer: userPeer(id),
    kicked_by: myId,
    date,
    banned_rights: {_: 'chatBannedRights', pFlags: flags(left ? ['view_messages', ...rights] : rights), until_date: 0}
  });
  const admin = (id: number, rights: string[]) => ({
    _: 'channelParticipantAdmin',
    pFlags: {can_edit: true},
    user_id: id,
    promoted_by: myId,
    date,
    admin_rights: {_: 'chatAdminRights', pFlags: flags(rights)}
  });
  const callParticipant = (id: number) => ({_: 'groupCallParticipant', pFlags: {}, peer: userPeer(id), date, source: 1, volume: 5000});
  const call = {_: 'inputGroupCall', id: '1', access_hash: '1'};
  const stickerSet = {_: 'inputStickerSetEmpty'};
  const peerColor = (color: number) => ({_: 'peerColor', pFlags: {}, color});

  const actions: [string, object, number?][] = [
    ['ChangeTitle', {prev_value: 'LangShots', new_value: 'LangShots renamed'}],
    ['ChangeAbout', {prev_value: 'The old description', new_value: 'The new description'}, userId],
    ['ChangeUsername', {prev_value: 'langshots_old', new_value: 'langshots_new'}],
    ['ChangeUsername', {prev_value: 'langshots_old', new_value: ''}, userId],
    ['ChangePhoto', {prev_photo: {_: 'photoEmpty', id: '0'}, new_photo: {_: 'photoEmpty', id: '0'}}],
    ['ToggleInvites', {new_value: true}],
    ['ToggleInvites', {new_value: false}],
    ['ToggleSignatures', {new_value: true}],
    ['ToggleSignatures', {new_value: false}],
    ['UpdatePinned', {message: message('A message that was pinned', true)}],
    ['UpdatePinned', {message: message('A message that was unpinned')}, userId],
    ['EditMessage', {prev_message: message('The text before the edit'), new_message: message('The text after the edit')}],
    ['DeleteMessage', {message: message('A message that was deleted')}],
    ['ParticipantJoin', {}, userId],
    ['ParticipantLeave', {}, userId],
    ['ParticipantInvite', {participant: member(userId)}],
    ['ParticipantToggleBan', {prev_participant: member(usernameUserId), new_participant: restricted(usernameUserId, [], true)}],
    ['ParticipantToggleBan', {prev_participant: member(userId), new_participant: restricted(userId, [], true)}],
    ['ParticipantToggleBan', {prev_participant: member(userId), new_participant: restricted(userId, BANNED_RIGHTS)}],
    ['ParticipantToggleBan', {prev_participant: restricted(usernameUserId, BANNED_RIGHTS), new_participant: member(usernameUserId)}],
    ['ParticipantToggleAdmin', {prev_participant: member(userId), new_participant: admin(userId, ADMIN_RIGHTS)}],
    ['ParticipantToggleAdmin', {prev_participant: admin(usernameUserId, ADMIN_RIGHTS), new_participant: member(usernameUserId)}],
    ['ChangeStickerSet', {prev_stickerset: stickerSet, new_stickerset: stickerSet}],
    ['TogglePreHistoryHidden', {new_value: true}],
    ['TogglePreHistoryHidden', {new_value: false}],
    ['DefaultBannedRights', {
      prev_banned_rights: {_: 'chatBannedRights', pFlags: {}, until_date: 0},
      new_banned_rights: {_: 'chatBannedRights', pFlags: flags(BANNED_RIGHTS), until_date: 0}
    }],
    ['StopPoll', {message: message('A poll that was stopped')}],
    ['ChangeLinkedChat', {prev_value: 0, new_value: linkedChannelId}],
    ['ChangeLinkedChat', {prev_value: linkedChannelId, new_value: 0}],
    ['ChangeLocation', {
      prev_value: {_: 'channelLocationEmpty'},
      new_value: {_: 'channelLocation', geo_point: {_: 'geoPointEmpty'}, address: 'Dubai, Sheikh Zayed Road'}
    }],
    ['ToggleSlowMode', {prev_value: 0, new_value: 60}],
    ['ToggleSlowMode', {prev_value: 60, new_value: 0}],
    ['StartGroupCall', {call}],
    ['DiscardGroupCall', {call}],
    ['ParticipantMute', {participant: callParticipant(userId)}],
    ['ParticipantUnmute', {participant: callParticipant(userId)}],
    ['ToggleGroupCallSetting', {join_muted: true}],
    ['ToggleGroupCallSetting', {join_muted: false}],
    ['ParticipantJoinByInvite', {pFlags: {}, invite: invite()}, userId],
    ['ExportedInviteDelete', {invite: invite({pFlags: {revoked: true}})}],
    ['ExportedInviteRevoke', {invite: invite()}],
    ['ExportedInviteEdit', {prev_invite: invite(), new_invite: invite({usage_limit: 10})}],
    ['ParticipantVolume', {participant: callParticipant(userId)}],
    ['ChangeHistoryTTL', {prev_value: 0, new_value: 86400}],
    ['ChangeHistoryTTL', {prev_value: 86400, new_value: 0}],
    ['ParticipantJoinByRequest', {invite: invite({pFlags: {request_needed: true}}), approved_by: myId}, userId],
    ['ParticipantJoinByRequest', {invite: {_: 'chatInvitePublicJoinRequests'}, approved_by: myId}, usernameUserId],
    ['ToggleNoForwards', {new_value: true}],
    ['ToggleNoForwards', {new_value: false}],
    ['SendMessage', {message: message('A message that was sent')}, userId],
    ['ChangeAvailableReactions', {prev_value: {_: 'chatReactionsAll', pFlags: {}}, new_value: {_: 'chatReactionsNone'}}],
    ['ChangeUsernames', {prev_value: ['langshots_old'], new_value: ['langshots_new']}],
    ['ToggleForum', {new_value: true}],
    ['ToggleForum', {new_value: false}],
    ['CreateTopic', {topic: topic('Announcements')}],
    ['EditTopic', {prev_topic: topic('Announcements'), new_topic: topic('News')}],
    ['DeleteTopic', {topic: topic('News')}],
    ['PinTopic', {pFlags: {}, new_topic: topic('News', {pFlags: {pinned: true}})}],
    ['PinTopic', {pFlags: {}, prev_topic: topic('News', {pFlags: {pinned: true}})}],
    ['ToggleAntiSpam', {new_value: true}],
    ['ToggleAntiSpam', {new_value: false}],
    ['ChangePeerColor', {prev_value: peerColor(1), new_value: peerColor(2)}],
    ['ChangeProfilePeerColor', {prev_value: peerColor(1), new_value: peerColor(2)}],
    ['ChangeWallpaper', {prev_value: {_: 'wallPaperNoFile', id: '0', pFlags: {}}, new_value: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}],
    ['ChangeEmojiStatus', {prev_value: {_: 'emojiStatusEmpty'}, new_value: {_: 'emojiStatusEmpty'}}],
    ['ChangeEmojiStickerSet', {prev_stickerset: stickerSet, new_stickerset: stickerSet}],
    ['ToggleSignatureProfiles', {new_value: true}],
    ['ToggleSignatureProfiles', {new_value: false}],
    ['ParticipantSubExtend', {
      prev_participant: {...member(userId), subscription_until_date: date},
      new_participant: {...member(userId), subscription_until_date: date + 30 * 86400}
    }, userId],
    ['ToggleAutotranslation', {new_value: true}],
    ['ToggleAutotranslation', {new_value: false}],
    ['ParticipantEditRank', {user_id: myId, prev_rank: '', new_rank: 'Editor'}],
    ['ParticipantEditRank', {user_id: myId, prev_rank: 'Editor', new_rank: 'Chief editor'}],
    ['ParticipantEditRank', {user_id: myId, prev_rank: 'Chief editor', new_rank: ''}],
    ['ParticipantEditRank', {user_id: userId, prev_rank: '', new_rank: 'Moderator'}],
    ['ParticipantEditRank', {user_id: userId, prev_rank: 'Moderator', new_rank: 'Senior moderator'}],
    ['ParticipantEditRank', {user_id: userId, prev_rank: 'Senior moderator', new_rank: ''}]
  ];

  // newest first, as the server answers
  return actions.map(([kind, fields, actorId], idx) => ({
    _: 'channelAdminLogEvent',
    id: String(10_000 - idx),
    date: date - idx * 60,
    user_id: actorId ?? myId,
    action: {_: 'channelAdminLogEventAction' + kind, ...fields}
  }));
}

const DAY = 86400;

function graph(name: string, stackedWith?: string) {
  const start = Date.UTC(2026, 10, 24);
  const x = Array.from({length: 7}, (_, i) => start + i * DAY * 1000);
  return {
    _: 'statsGraph',
    json: {
      _: 'dataJSON',
      data: JSON.stringify({
        ...(stackedWith ? {
          columns: [
            ['x', ...x],
            ['y0', 80, 95, 88, 102, 110, 105, 118],
            ['y1', 1, 4, 2, 5, 2, 3, 3]
          ],
          types: {x: 'x', y0: 'bar', y1: 'bar'},
          names: {y0: name, y1: stackedWith},
          colors: {y0: 'BLUE#3497ED', y1: 'GREEN#4BD964'},
          stacked: true
        } : {
          columns: [['x', ...x], ['y0', 120, 135, 128, 150, 162, 158, 171]],
          types: {x: 'x', y0: 'line'},
          names: {y0: name},
          colors: {y0: 'BLUE#3497ED'}
        }),
        hidden: [],
        title: '',
        xTickFormatter: 'statsFormat(\'day\')',
        xTooltipFormatter: 'statsTooltipFormat(\'day\')',
        xRangeFormatter: 'null',
        yTickFormatter: 'statsFormatKMBT',
        yTooltipFormatter: 'statsFormatTooltipValue'
      })
    }
  };
}

const abs = (current: number, previous: number) => ({_: 'statsAbsValueAndPrev', current, previous});

function period() {
  const max = Math.floor(Date.UTC(2026, 11, 1) / 1000);
  return {_: 'statsDateRangeDays', min_date: max - 7 * DAY, max_date: max};
}

export function makeBroadcastStats(withRecentPosts?: boolean) {
  const graphs = [
    'growth_graph', 'followers_graph', 'mute_graph', 'top_hours_graph', 'interactions_graph', 'iv_interactions_graph',
    'views_by_source_graph', 'new_followers_by_source_graph', 'languages_graph', 'reactions_by_emotion_graph',
    'story_interactions_graph', 'story_reactions_by_emotion_graph'
  ];
  return {
    _: 'stats.broadcastStats',
    period: period(),
    followers: abs(1520, 1400),
    views_per_post: abs(830, 910),
    shares_per_post: abs(12, 9),
    reactions_per_post: abs(40, 38),
    views_per_story: abs(300, 280),
    shares_per_story: abs(5, 6),
    reactions_per_story: abs(21, 17),
    enabled_notifications: {_: 'statsPercentValue', part: 600, total: 1520},
    ...Object.fromEntries(graphs.map((key) => [
      key,
      key === 'views_by_source_graph' ? graph('Followers', 'Channels') : graph(key)
    ])),
    recent_posts_interactions: withRecentPosts ? [
      {_: 'postInteractionCountersMessage', msg_id: 101, views: 1240, forwards: 25, reactions: 64},
      {_: 'postInteractionCountersStory', story_id: 201, views: 540, forwards: 20, reactions: 29}
    ] : [] as any[]
  };
}

export function makeMessageStats() {
  return {
    _: 'stats.messageStats',
    views_graph: graph('Views', 'Shares'),
    reactions_by_emotion_graph: graph('Reactions')
  };
}

export function makeStoryStats() {
  return {...makeMessageStats(), _: 'stats.storyStats'};
}

export function makePollStats(empty?: boolean) {
  return {
    _: 'stats.pollStats',
    votes_graph: empty ? {_: 'statsGraphError', error: ''} : graph('Votes')
  };
}

export function makeStatsMessage(channelId: number, mid = 101) {
  const date = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  return {
    _: 'message',
    pFlags: {post: true},
    id: mid,
    mid,
    peerId: -channelId,
    peer_id: {_: 'peerChannel', channel_id: channelId},
    date,
    message: 'Release notes for the December update are now live.',
    entities: [] as any[],
    views: 1240,
    forwards: 25,
    reactions: {
      _: 'messageReactions',
      pFlags: {},
      results: [{_: 'reactionCount', pFlags: {}, reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 64}]
    }
  };
}

export function makeStatsStory(storyId = 201) {
  const date = Math.floor(Date.UTC(2026, 11, 1, 10) / 1000);
  return {
    _: 'storyItem',
    pFlags: {public: true},
    id: storyId,
    date,
    expire_date: date + DAY,
    media: {_: 'messageMediaUnsupported'},
    views: {
      _: 'storyViews',
      pFlags: {},
      views_count: 540,
      forwards_count: 20,
      reactions_count: 29
    }
  };
}

export function makePublicForwards(channelId: number, linkedChannelId: number) {
  const msg = makeStatsMessage(linkedChannelId || channelId, 102);
  const story = makeStatsStory(202);
  return {
    _: 'stats.publicForwards',
    count: 15,
    forwards: [
      {_: 'publicForwardMessage', message: msg},
      {_: 'publicForwardStory', peer: {_: 'peerChannel', channel_id: linkedChannelId || channelId}, story}
    ],
    next_offset: 'next',
    chats: [] as any[],
    users: [] as any[]
  };
}

export function makePollFixtures(channelId: number, userId: number, usernameUserId: number, quiz: boolean) {
  const date = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  const option0 = new Uint8Array([48]);
  const option1 = new Uint8Array([49]);
  const poll = {
    _: 'poll',
    id: quiz ? '90002' : '90001',
    pFlags: quiz ? {quiz: true, public_voters: true} : {public_voters: true},
    question: {_: 'textWithEntities', text: quiz ? 'Which planet is closest to the Sun?' : 'Best day for the weekly sync?', entities: [] as any[]},
    answers: [
      {_: 'pollAnswer', text: {_: 'textWithEntities', text: quiz ? 'Mercury' : 'Tuesday', entities: [] as any[]}, option: option0},
      {_: 'pollAnswer', text: {_: 'textWithEntities', text: quiz ? 'Venus' : 'Thursday', entities: [] as any[]}, option: option1}
    ]
  };
  const results = {
    _: 'pollResults',
    pFlags: {},
    results: [
      {_: 'pollAnswerVoters', pFlags: quiz ? {correct: true} : {}, option: option0, voters: 8},
      {_: 'pollAnswerVoters', pFlags: {}, option: option1, voters: 4}
    ],
    total_voters: 12
  };
  const message = {
    _: 'message',
    pFlags: {},
    id: quiz ? 302 : 301,
    mid: quiz ? 302 : 301,
    peerId: -channelId,
    peer_id: {_: 'peerChannel', channel_id: channelId},
    date,
    message: '',
    media: {_: 'messageMediaPoll', poll, results}
  };
  const votesList = {
    _: 'messages.votesList',
    count: 8,
    votes: [
      {_: 'messagePeerVote', peer: {_: 'peerUser', user_id: userId}, option: option0, date},
      {_: 'messagePeerVote', peer: {_: 'peerUser', user_id: usernameUserId}, option: option0, date: date - 120}
    ],
    chats: [] as any[],
    users: [] as any[],
    next_offset: 'next'
  };
  return {message, poll: {poll, results}, votesList};
}

export function makeStarGiftFixtures(ownerPeerId: number, senderUserId: number) {
  const date = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  const stickerDoc = {
    _: 'document',
    pFlags: {},
    id: '9301',
    access_hash: '9301',
    file_reference: new Uint8Array(0),
    date,
    mime_type: 'image/webp',
    size: 1024,
    thumbs: [] as any[],
    dc_id: 2,
    type: 'sticker',
    sticker: 1,
    // The grid observes every gift as animated. Defer the local still to its visibility pass
    // so the first pass does not start a second render that the observer cancels.
    animated: true,
    stickerEmojiRaw: '🎁',
    w: 512,
    h: 512,
    attributes: [
      {_: 'documentAttributeSticker', pFlags: {}, alt: '🎁', stickerset: {_: 'inputStickerSetEmpty'}},
      {_: 'documentAttributeImageSize', w: 512, h: 512}
    ]
  };
  const makeUnique = (id: string, num: number, pinned: boolean, wearing: boolean) => {
    const model = {_: 'starGiftAttributeModel', pFlags: {}, name: 'Cobalt', document: stickerDoc, rarity: {_: 'starGiftAttributeRarityRare'}};
    const backdrop = {
      _: 'starGiftAttributeBackdrop',
      name: 'Midnight',
      backdrop_id: 1,
      center_color: 0x2b5278,
      edge_color: 0x17212b,
      pattern_color: 0x8aa8c4,
      text_color: 0xffffff,
      rarity: {_: 'starGiftAttributeRarity', permille: 20}
    };
    const pattern = {_: 'starGiftAttributePattern', name: 'Sparks', document: stickerDoc, rarity: {_: 'starGiftAttributeRarity', permille: 15}};
    const raw = {
      _: 'starGiftUnique',
      pFlags: {},
      id,
      gift_id: '7001',
      title: 'Star Lantern',
      slug: `StarLantern-${num}`,
      num,
      owner_id: ownerPeerId < 0 ? {_: 'peerChannel', channel_id: -ownerPeerId} : {_: 'peerUser', user_id: ownerPeerId},
      availability_issued: 42,
      availability_total: 5000,
      attributes: [model, backdrop, pattern]
    };
    const input = ownerPeerId < 0 ?
      {_: 'inputSavedStarGiftChat', peer: {_: 'inputPeerChannel', channel_id: -ownerPeerId, access_hash: '0'}, saved_id: id} :
      {_: 'inputSavedStarGiftUser', msg_id: 500 + num};
    return {
      type: 'stargift',
      raw,
      sticker: stickerDoc,
      isIncoming: true,
      isUpgraded: true,
      isWearing: wearing,
      ownerId: ownerPeerId,
      collectibleAttributes: {model, backdrop, pattern},
      input,
      saved: {
        _: 'savedStarGift',
        pFlags: pinned ? {pinned_to_top: true} : {},
        gift: raw,
        from_id: {_: 'peerUser', user_id: senderUserId},
        date,
        msg_id: 500 + num,
        saved_id: id,
        collection_id: [1]
      }
    };
  };
  const collections = [
    {_: 'starGiftCollection', collection_id: 1, title: 'Favorites', gifts_count: 2, hash: '1'},
    {_: 'starGiftCollection', collection_id: 2, title: 'Rare', gifts_count: 0, hash: '2'}
  ];
  const listGifts = [
    {
      type: 'stargift',
      raw: {
        _: 'starGift',
        pFlags: {limited: true, require_premium: true},
        id: '7101',
        title: 'Crown',
        sticker: stickerDoc,
        stars: 500,
        convert_stars: 400,
        availability_remains: 120,
        availability_total: 1000
      },
      sticker: stickerDoc
    },
    {
      type: 'stargift',
      raw: {
        _: 'starGift',
        pFlags: {limited: true, sold_out: true},
        id: '7102',
        title: 'Vintage Bell',
        sticker: stickerDoc,
        stars: 250,
        convert_stars: 200,
        availability_remains: 0,
        availability_total: 500
      },
      sticker: stickerDoc
    }
  ];
  return {
    collections,
    gifts: [makeUnique('7002', 7, true, true), makeUnique('7003', 8, false, false)],
    listGifts
  };
}

export function makeBoostsFixtures(userId: number, usernameUserId: number) {
  const now = Math.floor(Date.now() / 1000);
  const status = {
    _: 'premium.boostsStatus',
    pFlags: {my_boost: true},
    level: 3,
    current_level_boosts: 6,
    boosts: 10,
    gift_boosts: 4,
    next_level_boosts: 15,
    premium_audience: {_: 'statsPercentValue', part: 120, total: 800},
    boost_url: 'https://t.me/boost/langshots',
    prepaid_giveaways: [
      {_: 'prepaidStarsGiveaway', id: '501', stars: 1000, quantity: 5, boosts: 4, date: now}
    ]
  };
  const boostsList = {
    _: 'premium.boostsList',
    count: 10,
    boosts: [
      {_: 'boost', pFlags: {}, id: 'b1', user_id: userId, date: now - 3600, expires: now + 30 * DAY, multiplier: 2},
      {_: 'boost', pFlags: {giveaway: true, unclaimed: true}, id: 'b2', date: now - 7200, expires: now + 90 * DAY},
      {_: 'boost', pFlags: {giveaway: true}, id: 'b3', date: now - 10800, expires: now + 180 * DAY}
    ],
    next_offset: 'next',
    users: [] as any[]
  };
  const giftsBoostsList = {
    _: 'premium.boostsList',
    count: 4,
    boosts: [
      {_: 'boost', pFlags: {gift: true}, id: 'g1', user_id: usernameUserId, date: now - 3600, expires: now + 90 * DAY}
    ],
    next_offset: 'next-gifts',
    users: [] as any[]
  };
  return {status, boostsList, giftsBoostsList};
}

export function makeInviteLinkFixtures(myId: number, usernameUserId: number) {
  const now = Math.floor(Date.now() / 1000);
  const base = (extra: object) => ({
    _: 'chatInviteExported',
    pFlags: {},
    admin_id: myId,
    date: now - 86400,
    start_date: now - 86400,
    ...extra
  });
  const permanent = base({pFlags: {permanent: true}, link: 'https://t.me/+LangShotsPrimary', usage: 5});
  const activePaid = base({
    link: 'https://t.me/+LangShotsPaid',
    title: 'VIP Subscribers',
    usage: 3,
    usage_limit: 10,
    requested: 2,
    expire_date: now + 3 * DAY,
    subscription_pricing: {_: 'starsSubscriptionPricing', period: 30 * DAY, amount: 250}
  });
  const activeUnusedLimit = base({
    link: 'https://t.me/+LangShotsUnusedLimit',
    title: 'Event Guests',
    usage: 0,
    usage_limit: 15
  });
  const activeUnusedOpen = base({
    link: 'https://t.me/+LangShotsOpen',
    title: 'Newsletter',
    usage: 0
  });
  const expired = base({
    link: 'https://t.me/+LangShotsExpired',
    title: 'Autumn Promo',
    usage: 0,
    expire_date: now - 3600
  });
  const limitReached = base({
    link: 'https://t.me/+LangShotsFull',
    title: 'Early Access',
    usage: 10,
    usage_limit: 10
  });
  const revoked = base({
    pFlags: {revoked: true},
    link: 'https://t.me/+LangShotsRevoked',
    title: 'Old Link',
    usage: 2
  });
  const adminsWithInvites = {
    _: 'messages.chatAdminsWithInvites',
    admins: [{_: 'chatAdminWithInvites', admin_id: usernameUserId, invites_count: 3, revoked_invites_count: 1}],
    users: [] as any[]
  };
  return {
    permanent,
    activePaid,
    activeUnusedLimit,
    activeUnusedOpen,
    expired,
    limitReached,
    revoked,
    adminsWithInvites
  };
}

export function makeInviteImporters(userIds: number[]) {
  const now = Math.floor(Date.now() / 1000);
  return {
    _: 'messages.chatInviteImporters',
    count: userIds.length,
    importers: userIds.map((uid, i) => ({
      _: 'chatInviteImporter',
      pFlags: {},
      user_id: uid,
      date: now - (i + 1) * 600
    })),
    users: [] as any[]
  };
}

// Each synthetic restricted member carries 2–3 flags so every exception label stays visible on one line without ellipsis clipping
export function makeExceptionParticipants(myId: number, userIds: number[]) {
  const now = Math.floor(Date.now() / 1000);
  const groups: string[][] = [
    ['send_plain', 'send_media', 'invite_users'],
    ['pin_messages', 'edit_rank', 'change_info'],
    ['send_photos', 'send_videos', 'send_stickers'],
    ['send_audios', 'send_docs', 'send_voices'],
    ['send_roundvideos', 'embed_links', 'send_polls'],
    []
  ];
  return groups.map((rights, idx) => ({
    _: 'channelParticipantBanned',
    pFlags: {},
    peer: {_: 'peerUser', user_id: userIds[idx]},
    kicked_by: myId,
    date: now - (idx + 1) * 300,
    banned_rights: {_: 'chatBannedRights', pFlags: flags(rights), until_date: 0}
  }));
}

export function makeCommunityFixtures(
  communityId: number,
  myId: number,
  userId: number,
  usernameUserId: number,
  groupId: number,
  channelId: number,
  botId: number
) {
  const now = Math.floor(Date.now() / 1000);
  const community = {
    _: 'community',
    pFlags: {creator: true},
    id: communityId,
    title: 'Design Team',
    photo: {_: 'chatPhotoEmpty'},
    date: now - 7 * DAY,
    admin_rights: {
      _: 'chatAdminRights',
      pFlags: {change_info: true, manage_linked_peers: true, ban_users: true, add_admins: true}
    },
    default_banned_rights: {
      _: 'chatBannedRights',
      pFlags: {manage_linked_peers: true},
      until_date: 0
    }
  };
  const communityFull = {
    _: 'communityFull',
    pFlags: {},
    id: communityId,
    about: 'Shared workspace for product channels and groups.',
    chat_photo: {_: 'photoEmpty', id: '0'},
    participants_count: 14,
    admins_count: 2,
    kicked_count: 1,
    peer_link_requests_pending: 4,
    linked_peers: [
      {_: 'communityPeer', pFlags: {}, visible: true, peer: {_: 'peerChannel', channel_id: groupId}},
      {_: 'communityPeer', pFlags: {}, visible: false, peer: {_: 'peerChannel', channel_id: channelId}}
    ]
  };
  const requests = [
    {_: 'communityPeerRequest', pFlags: {visible: true}, peer: {_: 'peerChannel', channel_id: groupId}, requested_by: userId, date: now - 300},
    {_: 'communityPeerRequest', pFlags: {visible: true}, peer: {_: 'peerChannel', channel_id: channelId}, requested_by: usernameUserId, date: now - 600},
    {_: 'communityPeerRequest', pFlags: {visible: true}, peer: {_: 'peerUser', user_id: botId}, requested_by: userId, date: now - 900},
    // unknown requester id (not in peers store) exercises the "Suggested by someone" fallback and hidden badge
    {_: 'communityPeerRequest', pFlags: {}, peer: {_: 'peerChannel', channel_id: groupId + 99999}, requested_by: 999999881, date: now - 1200}
  ];
  const adminParticipant = {
    _: 'channelParticipantAdmin',
    pFlags: {can_edit: true},
    user_id: usernameUserId,
    promoted_by: myId,
    date: now - DAY,
    admin_rights: {
      _: 'chatAdminRights',
      pFlags: {change_info: true, manage_linked_peers: true, ban_users: true}
    }
  };
  return {community, communityFull, requests, adminParticipant};
}

export function makeSavedMusicDocs() {
  const date = Math.floor(Date.UTC(2026, 11, 1, 12) / 1000);
  return [
    {
      _: 'document',
      pFlags: {},
      id: '9401',
      access_hash: '9401',
      file_reference: new Uint8Array(0),
      date,
      mime_type: 'audio/mpeg',
      size: 4_200_000,
      dc_id: 2,
      type: 'audio',
      duration: 215,
      attributes: [{_: 'documentAttributeAudio', pFlags: {}, duration: 215, title: 'Midnight Echo', performer: 'Aurora'}]
    },
    {
      _: 'document',
      pFlags: {},
      id: '9402',
      access_hash: '9402',
      file_reference: new Uint8Array(0),
      date: date - 3600,
      mime_type: 'audio/mpeg',
      size: 3_600_000,
      dc_id: 2,
      type: 'audio',
      duration: 184,
      attributes: [{_: 'documentAttributeAudio', pFlags: {}, duration: 184, title: 'Harbor Lights', performer: 'Solstice'}]
    }
  ];
}

export function makeGroupStickerSets() {
  const stickerSet = {
    _: 'stickerSet',
    pFlags: {},
    id: '8801',
    access_hash: '8801',
    title: 'LangShots Stickers',
    short_name: 'langshots_stickers',
    count: 12,
    hash: 1
  };
  const emojiSet = {
    _: 'stickerSet',
    pFlags: {emojis: true},
    id: '8802',
    access_hash: '8802',
    title: 'LangShots Emoji',
    short_name: 'langshots_emoji',
    count: 20,
    hash: 2
  };
  return {stickerSet, emojiSet};
}

export function makeMegagroupStats({userId, usernameUserId}: Pick<AdminLogPeers, 'userId' | 'usernameUserId'>) {
  const graphs = [
    'growth_graph', 'members_graph', 'new_members_by_source_graph', 'languages_graph', 'messages_graph', 'actions_graph',
    'top_hours_graph', 'weekdays_graph'
  ];
  return {
    _: 'stats.megagroupStats',
    period: period(),
    members: abs(320, 300),
    messages: abs(4100, 3900),
    viewers: abs(210, 190),
    posters: abs(64, 70),
    ...Object.fromEntries(graphs.map((key) => [key, graph(key)])),
    top_posters: [
      {_: 'statsGroupTopPoster', user_id: userId, messages: 412, avg_chars: 38},
      {_: 'statsGroupTopPoster', user_id: usernameUserId, messages: 97, avg_chars: 120}
    ],
    top_admins: [
      {_: 'statsGroupTopAdmin', user_id: userId, deleted: 14, kicked: 3, banned: 2},
      {_: 'statsGroupTopAdmin', user_id: usernameUserId, deleted: 1, kicked: 0, banned: 5}
    ],
    top_inviters: [
      {_: 'statsGroupTopInviter', user_id: userId, invitations: 25},
      {_: 'statsGroupTopInviter', user_id: usernameUserId, invitations: 3}
    ],
    users: [] as any[]
  };
}
