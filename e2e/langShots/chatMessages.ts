/*
 * The messages the chat runner shows, a screen at a time. Each draft is a message as the worker would hand it to the
 * chat, minus what the runner fills in (ids, peer, author, date): add a draft to a screen, or a screen to the list.
 * Messages that pick a different key by who sent them or where (self / another user, group / channel, with or
 * without an amount) stand side by side, one per variant.
 */

export type Scene = 'self' | 'user' | 'bot' | 'group' | 'channel' | 'basic';

/** Real peers of the account and objects the worker knows: what a draft may point at */
export type ChatContext = {
  myId: number,
  user: number,
  user2: number,
  bot: number,
  group: number,
  channel: number,
  basic: number,
  now: number,
  gift: any,
  sticker: any
};

type Obj = {[key: string]: any};

export type Draft = {
  /** `me`, the chat's own peer (a user, a channel's post), or another user in a group; by default as the scene sends */
  from?: 'me' | 'peer' | 'user',
  action?: Obj,
  media?: Obj,
  message?: string,
  /** the index of the draft of the same screen this one replies to */
  replyTo?: number,
  [field: string]: any
};

export type PlaceholderKind =
  | 'saved'
  | 'noScheduledMessages'
  | 'welcome'
  | 'restrictedChannel'
  | 'sensitiveChannel'
  | 'restrictedUser'
  | 'businessIntro'
  | 'businessIntroSticker'
  | 'premiumRequired'
  | 'paidMessages'
  | 'directMessages'
  | 'paidDirectMessages'
  | 'topic'
  | 'adminLogs'
  | 'botInfo'
  | 'botforum'
  | 'unknownUser';

export type ChatScreenAction =
  | {kind: 'transcribeErrors', items: Array<{index: number, failure?: {reason: string, languageName?: string}, cloud?: boolean}>}
  | {kind: 'pollExtra', selectIndex: number, quizIndex: number}
  | {kind: 'pollRestricted', restriction: 'subscribersOnly' | 'subscribersJoinedTooRecently' | 'countries'}
  | {kind: 'summarize', mode: 'ok' | 'limited'}
  | {kind: 'factcheckTooltip'}
  | {kind: 'diceTooltip', canSend: boolean}
  | {kind: 'widgetNetworkTooltip'}
  | {kind: 'sponsored'}
  | {kind: 'suggestedPostPopup', mode: 'reject' | 'accept'}
  | {kind: 'calendarClear'}
  | {kind: 'a11yMedia'}
  | {kind: 'welcomePreview'}
  | {kind: 'placeholder', type: PlaceholderKind}
  | {kind: 'translationBar', mode: 'menu' | 'original'}
  | {kind: 'reactionsMenu', mode: 'tagPremium' | 'effects' | 'clearRecent'}
  | {kind: 'reactionContextShowAll'}
  | {kind: 'stickersContext', mode: 'sticker' | 'gif' | 'customEmoji' | 'emojiStatus'}
  | {kind: 'topbarStatus', mode: 'replies' | 'support' | 'week' | 'kicked'}
  | {kind: 'forumAllMessages'}
  | {kind: 'chatlistDraft'}
  | {kind: 'businessHoursNextDay'}
  | {kind: 'languagesCount'}
  | {kind: 'sessionsFreshReset'}
  | {kind: 'paidMediaPurchased'};

export type ChatScreen = {
  name: string,
  scene: Scene,
  drafts: (c: ChatContext) => Draft[],
  /** Opens the giveaway's "Learn more" over the screen, with this answer of the server about it */
  giveawayInfo?: {message: number, info: (c: ChatContext) => Obj},
  /** Extra local tab interaction or overlay after the screen's messages are shown */
  afterShow?: ChatScreenAction,
  /** Roots scanned instead of the default `[BUBBLES]` */
  roots?: string[],
  /** Messages per screenshot, for bubbles too tall for all of them to stand in one */
  perShot?: number
};

export const FAKE_COMMUNITY_ID = 990001;
export const FAKE_NON_CONTACT_USER_ID = 990002;
export const FAKE_MONOFORUM_CHANNEL_ID = 990003;
export const EXPIRED_STORY_ID = 101;
export const LIVE_STORY_ID = 102;
const HIDDEN_PEER_ID = 2666000;

export const FAKE_JPEG_BYTES = [255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, 0, 72, 0, 72, 0, 0, 255, 219, 0, 67, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 194, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0, 255, 196, 0, 20, 16, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 218, 0, 8, 1, 1, 0, 1, 63, 16];

// RFC 1950 zlib-deflated minimal HTML widget: "Live status: Online"
const WIDGET_HTML_ZLIB = [120, 156, 37, 204, 193, 13, 131, 48, 12, 0, 192, 85, 92, 254, 136, 82, 245, 21, 66, 38, 168, 196, 12, 105, 99, 192, 82, 112, 34, 108, 16, 217, 30, 21, 62, 247, 60, 251, 8, 233, 167, 37, 35, 204, 186, 68, 103, 111, 191, 41, 20, 16, 45, 17, 251, 106, 241, 235, 68, 108, 158, 93, 246, 33, 16, 79, 166, 125, 229, 163, 27, 19, 171, 105, 223, 249, 0, 241, 44, 181, 224, 74, 99, 229, 62, 180, 35, 136, 122, 221, 196, 192, 192, 145, 24, 109, 243, 207, 156, 109, 174, 249, 4, 171, 162, 39, 109];

export const inlinePhoto = (id: string, w = 240, h = 180): Obj => ({
  _: 'photo',
  pFlags: {},
  id,
  access_hash: '0',
  file_reference: [] as number[],
  date: 0,
  sizes: [{_: 'photoCachedSize', type: 'm', w, h, bytes: FAKE_JPEG_BYTES}],
  dc_id: 2
});

const fileDoc = (id: string, fileName: string, size: number, mimeType = 'application/octet-stream', type?: string): Obj => ({
  _: 'document',
  id,
  access_hash: '0',
  file_reference: [] as number[],
  date: 0,
  mime_type: mimeType,
  size,
  dc_id: 2,
  file_name: fileName,
  attributes: fileName ? [{_: 'documentAttributeFilename', file_name: fileName}] : [],
  ...(type ? {type} : {})
});

const relativeDateMessage = (pairs: Array<[string, number]>): Draft => {
  const parts: string[] = [];
  const entities: Obj[] = [];
  let offset = 0;
  for(const [label, date] of pairs) {
    const line = `${label}: placeholder`;
    const start = offset + label.length + 2;
    entities.push({_: 'messageEntityFormattedDate', pFlags: {relative: true}, offset: start, length: 'placeholder'.length, date});
    parts.push(line);
    offset += line.length + 1;
  }

  return {message: parts.join('\n'), entities};
};

const richPreviewDraft = (block: Obj, documents: Obj[] = []): Draft => ({
  message: '',
  entities: [],
  rich_message: {_: 'richMessage', pFlags: {}, blocks: [block], photos: [], documents}
});

const text = (value: string) => ({_: 'textWithEntities', text: value, entities: [] as any[]});
const stars = (amount: number) => ({_: 'starsAmount', amount, nanos: 0});
const peerUser = (userId: number) => ({_: 'peerUser', user_id: userId});
const peerChannel = (peerId: number) => ({_: 'peerChannel', channel_id: -peerId});
const HOUR = 3600;
const rarity = {_: 'starGiftAttributeRarity', permille: 15};

/** A collectible made of the account's regular gift: its sticker stands for the model and the pattern */
const uniqueGift = (c: ChatContext): Obj => c.gift && {
  _: 'starGiftUnique',
  pFlags: {},
  id: c.gift.id,
  gift_id: c.gift.id,
  title: 'Plush Pepe',
  slug: 'PlushPepe-1',
  num: 17,
  attributes: [
    {_: 'starGiftAttributeModel', pFlags: {}, name: 'Citrus', document: c.sticker, rarity},
    {_: 'starGiftAttributePattern', name: 'Cow', document: c.sticker, rarity},
    {_: 'starGiftAttributeBackdrop', name: 'Sky Blue', backdrop_id: 1, center_color: 0x5ac8fa, edge_color: 0x1c7ed6, pattern_color: 0x0b5394, text_color: 0xffffff, rarity}
  ],
  availability_issued: 100,
  availability_total: 1000
};
const DAY = 24 * HOUR;

// `type` is what the worker adds as it saves one, read by the text previews of the call
const phoneCall = (type: 'out_ok' | 'in_ok' | 'missed' | 'cancelled', video = false, duration?: number): Obj => ({
  _: 'messageActionPhoneCall',
  pFlags: video ? {video: true} : {},
  call_id: '1',
  duration,
  reason: type === 'missed' ? {_: 'phoneCallDiscardReasonMissed'} : type === 'cancelled' ? {_: 'phoneCallDiscardReasonBusy'} : undefined,
  type: video ? 'video_' + type : type
});

const doc = (type: string, attributes: Obj[] = []): Obj => ({
  _: 'document',
  id: '9000000000000000001',
  access_hash: '0',
  file_reference: [] as number[],
  date: 0,
  mime_type: type === 'voice' ? 'audio/ogg' : 'video/mp4',
  size: 1000,
  dc_id: 2,
  attributes,
  type
});

const poll = (question: string, flags: Obj, answers = ['Tomorrow', 'Next week']): Obj => ({
  _: 'messageMediaPoll',
  poll: {
    _: 'poll',
    id: '' + Math.floor(Math.random() * 1e15),
    pFlags: flags,
    question: text(question),
    answers: answers.map((answer, idx) => ({_: 'pollAnswer', text: text(answer), option: [idx]})),
    chosenIndexes: [],
    correctIndexes: []
  },
  results: {_: 'pollResults', pFlags: {}, total_voters: 0}
});

function answeredPoll(quiz: boolean) {
  const media = quiz ? poll('Which planet is the largest?', {quiz: true}, ['Jupiter', 'Mars']) : poll('When do we meet?', {public_voters: true});
  media.poll.chosenIndexes = [0];
  if(quiz) media.poll.correctIndexes = [0];
  media.results.total_voters = quiz ? 5 : 3;
  media.results.results = [
    {_: 'pollAnswerVoters', pFlags: quiz ? {chosen: true, correct: true} : {chosen: true}, option: [0], voters: quiz ? 4 : 2},
    {_: 'pollAnswerVoters', pFlags: {}, option: [1], voters: 1}
  ];
  if(quiz) {
    media.results.solution = 'Jupiter is the largest planet of the Solar System.';
    media.results.solution_entities = [];
  }
  return media;
}

const webPage = (type: string, title: string, extra: Obj = {}): Draft => {
  const url = extra.url || 'https://t.me/telegram';
  return {
    message: url,
    entities: [{_: 'messageEntityUrl', offset: 0, length: url.length}],
    media: {
      _: 'messageMediaWebPage',
      pFlags: {},
      webpage: {
        _: 'webPage',
        id: '' + Math.floor(Math.random() * 1e15),
        url,
        display_url: url.replace('https://', ''),
        hash: 0,
        type,
        site_name: 'Telegram',
        title,
        description: 'A preview of the link',
        pFlags: {},
        ...extra
      }
    }
  };
};

/** The giveaway's "Learn more" in each state the server can describe it in */
function giveawayInfoScreens(): ChatScreen[] {
  const giveaway = (c: ChatContext, fields: Obj = {}): Draft => ({media: {
    _: 'messageMediaGiveaway',
    pFlags: {},
    channels: [-c.channel],
    quantity: 3,
    months: 3,
    until_date: c.now + 5 * DAY,
    ...fields
  }});
  const results = (c: ChatContext, fields: Obj = {}): Draft => ({media: {
    _: 'messageMediaGiveawayResults',
    pFlags: {},
    channel_id: -c.channel,
    launch_msg_id: 1,
    winners_count: 3,
    unclaimed_count: 0,
    winners: [c.user],
    months: 3,
    until_date: c.now - DAY,
    ...fields
  }});
  const info = (fields: Obj) => (c: ChatContext) => ({_: 'payments.giveawayInfo', pFlags: {}, start_date: c.now - 3 * DAY, ...fields});
  const ended = (fields: Obj) => (c: ChatContext) => ({
    _: 'payments.giveawayInfoResults',
    pFlags: {},
    start_date: c.now - 6 * DAY,
    finish_date: c.now - DAY,
    winners_count: 3,
    activated_count: 2,
    ...fields
  });
  const screen = (name: string, draft: (c: ChatContext) => Draft, answer: (c: ChatContext) => Obj): ChatScreen => ({
    name: 'giveaway-info-' + name,
    scene: 'channel',
    drafts: (c) => [draft(c)],
    giveawayInfo: {message: 0, info: answer}
  });

  return [
    screen('take-part', (c) => giveaway(c), info({})),
    screen('participating', (c) => giveaway(c, {channels: [-c.channel, -c.group], pFlags: {only_new_subscribers: true}, prize_description: 'Mugs'}), info({pFlags: {participating: true}})),
    screen('participating-single', (c) => giveaway(c), info({pFlags: {participating: true}})),
    screen('too-early', (c) => giveaway(c), (c) => info({joined_too_early_date: c.now - 4 * DAY})(c)),
    screen('country', (c) => giveaway(c, {countries_iso2: ['DE']}), info({disallowed_country: 'FR'})),
    screen('admin', (c) => giveaway(c), (c) => info({admin_disallowed_chat_id: -c.channel})(c)),
    screen('stars', (c) => giveaway(c, {stars: 5000, quantity: 5}), info({})),
    screen('won', (c) => results(c), ended({pFlags: {winner: true}, gift_code_slug: 'abc'})),
    screen('not-won', (c) => results(c), ended({})),
    screen('refunded', (c) => results(c), ended({pFlags: {refunded: true}})),
    screen('stars-ended', (c) => results(c, {stars: 1000}), ended({stars_prize: 1000}))
  ];
}

const announcement = (): Draft[] => [{
  message: 'This long announcement describes the upcoming schedule, venue details, speaker sessions, and registration deadlines for all attendees.',
  summary_from_language: 'en'
}];

const suggestedPost = (): Draft[] => [{
  message: 'A post for the channel',
  suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(100)}
}];

const spanishMessages = (): Draft[] => [
  {message: 'Hola amigo, esta semana tenemos una reunión importante sobre el proyecto.'},
  {message: 'Por favor revisa los documentos antes del viernes por la tarde.'},
  {message: 'Necesitamos confirmar el horario con todo el equipo de diseño.'},
  {message: 'También podemos compartir las notas actualizadas después de la llamada.'},
  {message: 'La presentación principal comenzará puntualmente a las diez de la mañana.'},
  {message: 'Avísame si necesitas más información sobre los cambios recientes.'},
  {message: 'Muchas gracias por tu ayuda y por preparar todos los materiales.'},
  {message: 'Nos vemos mañana en la oficina para terminar los últimos detalles.'},
  {message: 'Espero que tengas una excelente tarde y buen fin de semana.'}
];

export const CHAT_SCREENS: ChatScreen[] = [{
  name: 'user-calls',
  scene: 'user',
  drafts: () => [
    ...[false, true].flatMap((video): Draft[] => [
      {from: 'me', action: phoneCall('out_ok', video, 65)},
      {from: 'me', action: phoneCall('missed', video)},
      {action: phoneCall('in_ok', video, video ? 65 : 125)},
      {action: phoneCall('missed', video)},
      {action: phoneCall('cancelled', video)}
    ]),
    // a reply shows a service message as text: the calls' and other actions' plain wording
    {from: 'me', message: 'Sorry, missed it', replyTo: 1},
    {from: 'me', message: 'Call me back', replyTo: 2},
    {from: 'me', message: 'Later', replyTo: 3},
    {from: 'me', message: 'Busy', replyTo: 4},
    {from: 'me', message: 'Video', replyTo: 5},
    {from: 'me', message: 'Video, missed', replyTo: 6},
    {from: 'me', message: 'Video, in', replyTo: 7},
    {from: 'me', message: 'Video, cancelled', replyTo: 9}
  ]
}, {
  name: 'user-conference',
  scene: 'user',
  drafts: (c) => [
    {action: {_: 'messageActionConferenceCall', pFlags: {}, call_id: '2', other_participants: [peerUser(c.user2)]}},
    {action: {_: 'messageActionConferenceCall', pFlags: {active: true}, call_id: '2', other_participants: [peerUser(c.user2)]}},
    {action: {_: 'messageActionConferenceCall', pFlags: {missed: true}, call_id: '2'}},
    {from: 'me', action: {_: 'messageActionConferenceCall', pFlags: {missed: true}, call_id: '2'}},
    {from: 'me', action: {_: 'messageActionConferenceCall', pFlags: {}, call_id: '2', duration: 300, other_participants: [peerUser(c.user2)]}},
    {action: {_: 'messageActionConferenceCall', pFlags: {video: true}, call_id: '2', duration: 300}}
  ]
}, {
  name: 'user-service',
  scene: 'user',
  drafts: (c) => [
    {action: {_: 'messageActionContactSignUp'}},
    {action: {_: 'messageActionSetMessagesTTL', period: DAY}},
    {from: 'me', action: {_: 'messageActionSetMessagesTTL', period: 3 * 30 * DAY}},
    {action: {_: 'messageActionSetMessagesTTL', period: 0}},
    {from: 'me', action: {_: 'messageActionSetMessagesTTL', period: 0}},
    {action: {_: 'messageActionSetChatTheme', theme: {_: 'chatTheme', emoticon: '🌸'}}},
    {from: 'me', action: {_: 'messageActionSetChatTheme', theme: {_: 'chatTheme', emoticon: '🌸'}}},
    {action: {_: 'messageActionSetChatTheme', theme: {_: 'chatTheme', emoticon: ''}}},
    {from: 'me', action: {_: 'messageActionSetChatTheme', theme: {_: 'chatTheme', emoticon: ''}}},
    {action: {_: 'messageActionSetChatWallPaper', pFlags: {same: true}, wallpaper: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}},
    {from: 'me', action: {_: 'messageActionSetChatWallPaper', pFlags: {same: true}, wallpaper: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}},
    {action: {_: 'messageActionSuggestBirthday', birthday: {_: 'birthday', day: 12, month: 4}}},
    {from: 'me', action: {_: 'messageActionSuggestBirthday', birthday: {_: 'birthday', day: 12, month: 4, year: 1995}}},
    {action: {_: 'messageActionNoPaidMessagesTokenUsed'}},
    {from: 'me', action: {_: 'messageActionNoPaidMessagesTokenUsed'}},
    {action: {_: 'messageActionPaidMessagesRefunded', count: 2, stars: 20}},
    {from: 'me', action: {_: 'messageActionPaidMessagesRefunded', count: 2, stars: 20}},
    {action: {_: 'messageActionChangeCreator', new_creator_id: c.myId}}
  ]
}, {
  name: 'user-wallpapers',
  scene: 'user',
  drafts: () => {
    const wallpaper = {_: 'wallPaperNoFile', id: '0', pFlags: {}, settings: {_: 'wallPaperSettings', pFlags: {}, background_color: 0x88aacc, second_background_color: 0xccaa88, rotation: 45}};
    return [
      {action: {_: 'messageActionSetChatWallPaper', pFlags: {}, wallpaper}},
      {action: {_: 'messageActionSetChatWallPaper', pFlags: {for_both: true}, wallpaper}},
      {from: 'me', action: {_: 'messageActionSetChatWallPaper', pFlags: {}, wallpaper}},
      {from: 'me', action: {_: 'messageActionSetChatWallPaper', pFlags: {for_both: true}, wallpaper}}
    ];
  }
}, {
  name: 'user-payments',
  scene: 'user',
  drafts: () => [
    {media: {_: 'messageMediaInvoice', pFlags: {}, title: 'Coffee beans', description: 'A pack of 250 g', currency: 'USD', total_amount: 1250, start_param: ''}},
    {media: {_: 'messageMediaInvoice', pFlags: {test: true}, title: 'Coffee beans', description: 'A pack of 250 g', currency: 'USD', total_amount: 1250, start_param: ''}},
    {media: {_: 'messageMediaInvoice', pFlags: {}, title: 'Coffee beans', description: 'A pack of 250 g', currency: 'USD', total_amount: 1250, start_param: '', receipt_msg_id: 1}},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {}, currency: 'USD', total_amount: 1250}},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {}, currency: 'USD', total_amount: 1250}, replyTo: 0},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {recurring_init: true}, currency: 'USD', total_amount: 1250}},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {recurring_init: true}, currency: 'USD', total_amount: 1250}, replyTo: 0},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {recurring_used: true}, currency: 'USD', total_amount: 1250}},
    {from: 'me', action: {_: 'messageActionPaymentSent', pFlags: {recurring_used: true}, currency: 'USD', total_amount: 1250}, replyTo: 0},
    {action: {_: 'messageActionPaymentRefunded', pFlags: {}, peer: {_: 'peerUser', user_id: 1}, currency: 'USD', total_amount: 1250, charge: {_: 'paymentCharge', id: '1', provider_charge_id: '1'}}},
    {from: 'me', action: {_: 'messageActionWebViewDataSent', text: 'Order #12'}},
    {action: {_: 'messageActionBotAllowed', pFlags: {attach_menu: true}}},
    {action: {_: 'messageActionBotAllowed', pFlags: {from_request: true}}},
    {action: {_: 'messageActionBotAllowed', pFlags: {}, domain: 'example.com'}}
  ]
}, {
  name: 'user-premium-gifts',
  scene: 'user',
  perShot: 4,
  drafts: (c) => [
    {action: {_: 'messageActionGiftPremium', currency: 'USD', amount: 499, days: 90}},
    {from: 'me', action: {_: 'messageActionGiftPremium', currency: 'USD', amount: 499, days: 180, message: text('Happy birthday!')}},
    {action: {_: 'messageActionGiftCode', pFlags: {}, days: 90, slug: 'abc', boost_peer: peerChannel(c.channel)}},
    {action: {_: 'messageActionGiftCode', pFlags: {via_giveaway: true}, days: 180, slug: 'abc', boost_peer: peerChannel(c.channel)}},
    {action: {_: 'messageActionGiftCode', pFlags: {unclaimed: true}, days: 365, slug: 'abc', boost_peer: peerChannel(c.channel)}},
    {action: {_: 'messageActionGiftCode', pFlags: {}, days: 90, slug: 'abc'}}
  ]
}, {
  name: 'user-stars-gifts',
  scene: 'user',
  perShot: 4,
  drafts: (c) => [
    {action: {_: 'messageActionGiftStars', currency: 'USD', amount: 199, stars: 100}},
    {from: 'me', action: {_: 'messageActionGiftStars', currency: 'USD', amount: 199, stars: 100}},
    {action: {_: 'messageActionPrizeStars', pFlags: {}, stars: 500, transaction_id: '1', boost_peer: peerChannel(c.channel), giveaway_msg_id: 1}},
    {action: {_: 'messageActionGiftTon', currency: 'USD', amount: 300, crypto_currency: 'TON', crypto_amount: 1000000000}}
  ]
}, {
  name: 'user-star-gifts',
  scene: 'user',
  perShot: 6,
  drafts: (c) => [
    {action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift, message: text('Enjoy!')}},
    {action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift && {...c.gift, convert_stars: undefined}}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift && {...c.gift, convert_stars: undefined}}},
    {action: {_: 'messageActionStarGift', pFlags: {converted: true}, gift: c.gift}},
    {action: {_: 'messageActionStarGift', pFlags: {can_upgrade: true}, gift: c.gift, convert_stars: 15}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {can_upgrade: true}, gift: c.gift, upgrade_stars: 25}},
    {action: {_: 'messageActionStarGift', pFlags: {prepaid_upgrade: true}, gift: c.gift, upgrade_stars: 25}},
    {action: {_: 'messageActionStarGift', pFlags: {prepaid_upgrade: true}, gift: c.gift, upgrade_stars: 25, from_id: peerUser(c.user2)}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {prepaid_upgrade: true}, gift: c.gift, upgrade_stars: 25}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {prepaid_upgrade: true}, gift: c.gift, upgrade_stars: 25, from_id: peerUser(c.user2)}},
    {action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift, peer: peerChannel(c.channel), from_id: peerUser(c.user)}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift, peer: peerChannel(c.channel)}},
    {from: 'me', action: {_: 'messageActionStarGift', pFlags: {prepaid_upgrade: true}, gift: c.gift, upgrade_stars: 25, peer: peerChannel(c.channel)}}
  ]
}, {
  name: 'user-unique-gifts',
  scene: 'user',
  perShot: 7,
  drafts: (c) => {
    const gift = uniqueGift(c);
    const ton = {_: 'starsTonAmount', amount: 2500000000};
    return [
      {action: {_: 'messageActionStarGiftUnique', pFlags: {upgrade: true}, gift}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {upgrade: true}, gift}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {transferred: true}, gift}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {transferred: true}, gift}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {from_offer: true}, gift, resale_amount: stars(500)}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {prepaid_upgrade: true}, gift}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {prepaid_upgrade: true}, gift}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, resale_amount: stars(500)}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, resale_amount: ton}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, resale_amount: stars(500)}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, resale_amount: ton}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {upgrade: true}, gift, peer: peerChannel(c.channel), from_id: peerUser(c.user)}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {upgrade: true}, gift, peer: peerChannel(c.channel)}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {transferred: true}, gift, peer: peerChannel(c.channel), from_id: peerUser(c.user)}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {transferred: true}, gift, peer: peerChannel(c.channel)}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, peer: peerChannel(c.channel), from_id: peerUser(c.user), resale_amount: stars(500)}},
      {from: 'me', action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, peer: peerChannel(c.channel), resale_amount: ton}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, peer: peerChannel(c.channel), from_id: peerUser(c.user), resale_amount: ton}}
    ];
  }
}, {
  name: 'user-gift-offers',
  scene: 'user',
  perShot: 7,
  drafts: (c) => {
    const gift = uniqueGift(c);
    const offer = (flags: Obj, expiresIn: number): Obj => ({_: 'messageActionStarGiftPurchaseOffer', pFlags: flags, gift, price: stars(1000), expires_at: c.now + expiresIn});
    const declined = (flags: Obj): Obj => ({_: 'messageActionStarGiftPurchaseOfferDeclined', pFlags: flags, gift, price: stars(1000)});
    return [
      {action: offer({}, DAY)},
      {from: 'me', action: offer({}, DAY)},
      {action: offer({accepted: true}, DAY)},
      {action: offer({declined: true}, DAY)},
      {action: offer({}, -HOUR)},
      {action: declined({})},
      {from: 'me', action: declined({})},
      {action: declined({expired: true})},
      {action: {_: 'messageActionSetChatTheme', theme: {_: 'chatThemeUniqueGift', gift, theme_settings: []}}},
      {from: 'me', action: {_: 'messageActionSetChatTheme', theme: {_: 'chatThemeUniqueGift', gift, theme_settings: []}}}
    ];
  }
}, {
  name: 'user-sharing',
  scene: 'user',
  drafts: (c) => [
    {action: {_: 'messageActionNoForwardsToggle', prev_value: false, new_value: true}},
    {action: {_: 'messageActionNoForwardsToggle', prev_value: true, new_value: false}},
    {from: 'me', action: {_: 'messageActionNoForwardsToggle', prev_value: false, new_value: true}},
    {from: 'me', action: {_: 'messageActionNoForwardsToggle', prev_value: true, new_value: false}},
    {action: {_: 'messageActionNoForwardsToggle', prev_value: true, new_value: true}},
    {action: {_: 'messageActionNoForwardsToggle', prev_value: false, new_value: false}},
    {action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: true, new_value: false}},
    {action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: false, new_value: true}},
    {from: 'me', action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: true, new_value: false}},
    {from: 'me', action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: false, new_value: true}},
    {action: {_: 'messageActionNoForwardsRequest', pFlags: {expired: true}, prev_value: true, new_value: false}},
    {action: {_: 'messageActionManagedBotCreated', bot_id: c.bot}},
    {action: {_: 'messageActionSuggestProfilePhoto', photo: {_: 'photoEmpty', id: '0'}}},
    {from: 'me', action: {_: 'messageActionSuggestProfilePhoto', photo: {_: 'photoEmpty', id: '0'}}}
  ]
}, {
  name: 'user-bubbles',
  scene: 'user',
  perShot: 10,
  drafts: (c) => [
    {media: {_: 'messageMediaContact', phone_number: '+99966123456', first_name: 'Anna', last_name: 'Lee', vcard: '', user_id: 0}},
    {media: {_: 'messageMediaContact', phone_number: '+99966123456', first_name: 'Anna', last_name: 'Lee', vcard: 'BEGIN:VCARD\nVERSION:3.0\nEMAIL:anna@example.com\nEND:VCARD', user_id: 0}},
    {media: {_: 'messageMediaContact', phone_number: '+99966123457', first_name: 'Contact', last_name: '', vcard: '', user_id: c.user2}},
    {media: {_: 'messageMediaDice', value: 6, emoticon: '🎲'}},
    {message: 'Edited a moment ago', edit_date: c.now - 60},
    {message: 'Imported from another app', fwd_from: {_: 'messageFwdHeader', pFlags: {imported: true}, date: c.now - DAY, from_name: 'Anna'}},
    {message: 'Forwarded message', fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: c.now - DAY, from_id: peerChannel(c.channel)}},
    {media: {_: 'messageMediaPhoto', pFlags: {}, ttl_seconds: 10}},
    {from: 'me', media: {_: 'messageMediaPhoto', pFlags: {}, ttl_seconds: 10, photo: {_: 'photoEmpty', id: '1'}}},
    {media: {_: 'messageMediaDocument', pFlags: {video: true}, ttl_seconds: 10}},
    {media: {_: 'messageMediaDocument', pFlags: {voice: true}, ttl_seconds: 10, document: doc('voice', [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 3}])}},
    {from: 'me', media: {_: 'messageMediaDocument', pFlags: {round: true}, ttl_seconds: 10, document: doc('round', [{_: 'documentAttributeVideo', pFlags: {round_message: true}, duration: 3, w: 240, h: 240}])}},
    {media: {_: 'messageMediaDocument', pFlags: {round: true}, ttl_seconds: 10}},
    {media: {_: 'messageMediaDocument', pFlags: {voice: true}, ttl_seconds: 10}},
    {media: {_: 'messageMediaPhoto', pFlags: {}, ttl_seconds: 10, photo: {_: 'photoEmpty', id: '1'}}},
    {media: {_: 'messageMediaDocument', pFlags: {video: true}, ttl_seconds: 10, document: doc('video', [{_: 'documentAttributeVideo', pFlags: {}, duration: 3, w: 240, h: 240}])}},
    {from: 'me', media: {_: 'messageMediaDocument', pFlags: {video: true}, ttl_seconds: 10, document: doc('video', [{_: 'documentAttributeVideo', pFlags: {}, duration: 3, w: 240, h: 240}])}},
    {from: 'me', media: {_: 'messageMediaDocument', pFlags: {voice: true}, ttl_seconds: 10, document: doc('voice', [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 3}])}},
    {media: {_: 'messageMediaDocument', pFlags: {round: true}, ttl_seconds: 10, document: doc('round', [{_: 'documentAttributeVideo', pFlags: {round_message: true}, duration: 3, w: 240, h: 240}])}},
    {from: 'me', message: 'Sent by the bot for me', via_business_bot_id: c.bot}
  ]
}, {
  name: 'user-paid',
  scene: 'user',
  drafts: (c) => [
    {from: 'me', message: 'A message I paid for', paid_message_stars: 10},
    {message: 'A message paid for me', paid_message_stars: 10},
    {from: 'me', message: 'A message I could not pay for', paid_message_stars: 10, repayRequest: {}},
    {media: {_: 'messageMediaPaidMedia', stars_amount: 50, extended_media: [{_: 'messageExtendedMediaPreview', pFlags: {}, w: 400, h: 300}]}},
    {message: 'The moon landing was staged.', factcheck: {_: 'factCheck', pFlags: {}, country: 'US', text: text('This claim is false: there were six crewed landings.'), hash: '1'}},
    {message: 'From the channel', fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: c.now - DAY, from_id: peerChannel(c.channel), channel_post: 5, post_author: 'Anna'}},
    {media: {_: 'messageMediaContact', phone_number: '+99966123456', first_name: 'Anna', last_name: 'Lee', vcard: '', user_id: 0}},
    {from: 'me', message: 'Whose number is it?', replyTo: 6}
  ]
}, {
  name: 'user-reply-previews',
  scene: 'user',
  drafts: (c) => {
    // a reply shows the message it answers in one line of text: for a service message, its plain wording
    const actions: Draft[] = [
      {from: 'me', action: phoneCall('out_ok', false, 65)},
      {action: {_: 'messageActionContactSignUp'}},
      {action: {_: 'messageActionHistoryClear'}},
      {action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: true, new_value: false}},
      {action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: false, new_value: true}},
      {from: 'me', action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: true, new_value: false}},
      {from: 'me', action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: false, new_value: true}},
      {action: {_: 'messageActionPaidMessagesRefunded', count: 2, stars: 20}},
      {action: {_: 'messageActionSuggestedPostRefund', pFlags: {}}},
      {action: {_: 'messageActionSuggestedPostApproval', pFlags: {rejected: true}}},
      {action: {_: 'messageActionChannelCreate', title: 'Direct messages'}}
    ];
    return [...actions, ...actions.map((_, idx): Draft => ({from: 'me', message: 'Re', replyTo: idx}))];
  }
}, {
  name: 'self-gifts',
  scene: 'self',
  drafts: (c) => {
    const gift = uniqueGift(c);
    return [
      {action: {_: 'messageActionStarGiftUnique', pFlags: {upgrade: true}, gift}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {transferred: true}, gift}},
      {action: {_: 'messageActionStarGiftUnique', pFlags: {}, gift, resale_amount: {_: 'starsTonAmount', amount: 2500000000}}},
      {action: {_: 'messageActionStarGift', pFlags: {}, gift: c.gift}}
    ];
  }
}, {
  name: 'group-game',
  scene: 'group',
  drafts: (c) => [
    {from: 'me', media: {_: 'messageMediaGame', game: {_: 'game', id: '1', access_hash: '0', short_name: 'g', title: 'Lumberjack', description: 'Chop wood', photo: {_: 'photoEmpty', id: '0'}}}},
    {replyTo: 0, action: {_: 'messageActionGameScore', game_id: '1', score: 120}},
    {from: 'me', replyTo: 0, action: {_: 'messageActionGameScore', game_id: '1', score: 150}},
    {from: 'me', message: 'Pinned', replyTo: 1, edit_date: c.now - 30}
  ]
}, {
  name: 'user-webpages',
  scene: 'user',
  perShot: 9,
  drafts: () => [
    webPage('telegram_channel', 'A channel'),
    webPage('telegram_megagroup', 'A group'),
    webPage('telegram_bot', 'A bot'),
    webPage('telegram_botapp', 'A mini app'),
    webPage('telegram_user', 'A user'),
    webPage('telegram_chatlist', 'A folder'),
    webPage('telegram_channel_boost', 'Boost a channel'),
    webPage('telegram_livestream', 'A live stream'),
    webPage('telegram_nft', 'A collectible'),
    webPage('telegram_collection', 'A collection'),
    webPage('telegram_story_album', 'An album of stories'),
    webPage('telegram_channel_request', 'Ask to join'),
    webPage('telegram_stickerset', 'Stickers'),
    webPage('telegram_call', 'A group call'),
    webPage('telegram_aicomposetone', 'A writing style'),
    webPage('telegram_message', 'A post'),
    webPage('article', 'An article', {url: 'https://telegram.org/blog', cached_page: {_: 'page', pFlags: {}, url: 'https://telegram.org/blog', blocks: [], photos: [], documents: []}})
  ]
}, {
  name: 'user-polls',
  scene: 'user',
  perShot: 5,
  drafts: () => [
    {media: poll('When do we meet?', {})},
    {media: poll('When do we meet?', {public_voters: true})},
    {media: poll('Which planet is the largest?', {quiz: true}, ['Jupiter', 'Mars'])},
    {media: poll('Which planet is the largest?', {quiz: true, public_voters: true}, ['Jupiter', 'Mars'])},
    {media: poll('When do we meet?', {closed: true})},
    {media: poll('Which day suits everyone?', {multiple_choice: true}, ['Monday', 'Tuesday', 'Friday'])},
    {media: {...poll('When does it close?', {}), poll: {...poll('When does it close?', {}).poll, close_period: 3600, close_date: Math.floor(Date.now() / 1000) + 3000}}},
    {media: answeredPoll(true)},
    {media: answeredPoll(false)},
    {media: {_: 'messageMediaToDo', todo: {_: 'todoList', pFlags: {}, title: text('Trip'), list: [{_: 'todoItem', id: 1, title: text('Tickets')}, {_: 'todoItem', id: 2, title: text('Hotel')}]}}},
    {media: {_: 'messageMediaToDo', todo: {_: 'todoList', pFlags: {others_can_complete: true}, title: text('Trip'), list: [{_: 'todoItem', id: 1, title: text('Tickets')}, {_: 'todoItem', id: 2, title: text('Hotel')}]}, completions: [{_: 'todoCompletion', id: 1, completed_by: 1, date: 0}]}}
  ]
}, {
  name: 'user-checklist-actions',
  scene: 'user',
  drafts: () => {
    const list = {_: 'messageMediaToDo', todo: {_: 'todoList', pFlags: {others_can_complete: true}, title: text('Trip'), list: [{_: 'todoItem', id: 1, title: text('Tickets')}, {_: 'todoItem', id: 2, title: text('Hotel')}, {_: 'todoItem', id: 3, title: text('Visa')}]}};
    const answer = {_: 'pollAnswer', text: text('Saturday'), option: [3]};
    return [
      {from: 'me', media: list},
      {from: 'me', media: poll('Which day suits everyone?', {}, ['Monday', 'Tuesday'])},
      {from: 'me', replyTo: 0, action: {_: 'messageActionTodoAppendTasks', list: [{_: 'todoItem', id: 3, title: text('Visa')}]}},
      {from: 'me', replyTo: 0, action: {_: 'messageActionTodoAppendTasks', list: [{_: 'todoItem', id: 3, title: text('Visa')}, {_: 'todoItem', id: 4, title: text('Car')}]}},
      {replyTo: 0, action: {_: 'messageActionTodoAppendTasks', list: [{_: 'todoItem', id: 3, title: text('Visa')}, {_: 'todoItem', id: 4, title: text('Car')}]}},
      {from: 'me', replyTo: 0, action: {_: 'messageActionTodoCompletions', completed: [1], incompleted: []}},
      {from: 'me', replyTo: 0, action: {_: 'messageActionTodoCompletions', completed: [], incompleted: [2]}},
      {from: 'me', replyTo: 0, action: {_: 'messageActionTodoCompletions', completed: [1], incompleted: [2]}},
      {replyTo: 1, action: {_: 'messageActionPollAppendAnswer', answer}},
      {from: 'me', replyTo: 1, action: {_: 'messageActionPollAppendAnswer', answer}},
      {replyTo: 1, action: {_: 'messageActionPollDeleteAnswer', answer}},
      {from: 'me', replyTo: 1, action: {_: 'messageActionPollDeleteAnswer', answer}}
    ];
  }
}, {
  name: 'user-community',
  scene: 'bot',
  drafts: () => [
    {action: {_: 'messageActionChangeCommunity', community_id: 1}},
    {action: {_: 'messageActionChangeCommunity', community_id: 0}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 2e9, dapp_name: 'Wallet App'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 2e9, dapp_name: 'Wallet App', topic: 'signData'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 2e9, dapp_name: 'Wallet App', topic: 'disconnect'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {accepted: true}, session_id: '1', expires: 2e9, dapp_name: 'Wallet App'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {declined: true}, session_id: '1', expires: 2e9, dapp_name: 'Wallet App'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 1, dapp_name: 'Wallet App'}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 2e9}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {accepted: true}, session_id: '1', expires: 2e9}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {declined: true}, session_id: '1', expires: 2e9}},
    {action: {_: 'messageActionWalletTonConnectRequest', pFlags: {}, session_id: '1', expires: 1}},
    {media: {_: 'messageMediaGame', game: {_: 'game', id: '1', access_hash: '0', short_name: 'g', title: 'Lumberjack', description: 'Chop wood', photo: {_: 'photoEmpty', id: '0'}}}}
  ]
}, {
  name: 'group-members',
  scene: 'group',
  drafts: (c) => [
    {action: {_: 'messageActionChatCreate', title: 'Hiking club', users: [c.user]}},
    {from: 'me', action: {_: 'messageActionChatCreate', title: 'Hiking club', users: [c.user]}},
    {action: {_: 'messageActionChatAddUser', users: [c.user2]}},
    {action: {_: 'messageActionChatAddUsers', users: [c.user2, c.myId]}},
    {action: {_: 'messageActionChatJoined', users: [c.user]}},
    {from: 'me', action: {_: 'messageActionChatJoinedYou', users: [c.myId]}},
    {action: {_: 'messageActionChatJoinedByLink', inviter_id: c.user2}},
    {action: {_: 'messageActionChatJoinedByRequest'}},
    {from: 'me', action: {_: 'messageActionChatJoinedByRequest'}},
    {action: {_: 'messageActionChatLeave', user_id: c.user}},
    {from: 'me', action: {_: 'messageActionChatLeaveYou', user_id: c.myId}},
    {action: {_: 'messageActionChatDeleteUser', user_id: c.user2}},
    {action: {_: 'messageActionChatEditTitle', title: 'Hiking club'}},
    {action: {_: 'messageActionChatEditPhoto', photo: {_: 'photoEmpty', id: '0'}}},
    {action: {_: 'messageActionChatDeletePhoto'}},
    {action: {_: 'messageActionChatEditVideo', photo: {_: 'photoEmpty', id: '0'}}},
    {action: {_: 'messageActionChatJoinedViaCommunity', community_id: 0}},
    {action: {_: 'messageActionBoostApply', boosts: 2}},
    {action: {_: 'messageActionChannelMigrateFrom', title: 'Hiking club', chat_id: -c.basic}}
  ]
}, {
  name: 'group-service',
  scene: 'group',
  drafts: (c) => [
    {action: {_: 'messageActionPinMessage'}, reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 1}},
    {action: {_: 'messageActionPinMessage'}, reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 0x7effffff}},
    {action: {_: 'messageActionHistoryClear'}},
    {action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, type: 'started_by'}},
    {from: 'me', action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, type: 'started_byYou'}},
    {action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, duration: 600, type: 'ended_by'}},
    {from: 'me', action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, duration: 600, type: 'ended_byYou'}},
    {action: {_: 'messageActionInviteToGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, users: [c.user2]}},
    {action: {_: 'messageActionGroupCallScheduled', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, schedule_date: c.now + HOUR}},
    {action: {_: 'messageActionGroupCallScheduled', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, schedule_date: c.now + DAY}},
    {action: {_: 'messageActionGroupCallScheduled', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, schedule_date: c.now + 5 * DAY}},
    {action: {_: 'messageActionSetMessagesTTL', period: 7 * DAY}},
    {action: {_: 'messageActionGameScore', game_id: '1', score: 120}},
    {from: 'me', action: {_: 'messageActionGameScore', game_id: '1', score: 120}},
    {action: {_: 'messageActionSetChatWallPaper', pFlags: {}, wallpaper: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}},
    {action: {_: 'messageActionPaidMessagesPrice', pFlags: {}, stars: 10}},
    {action: {_: 'messageActionPaidMessagesPrice', pFlags: {}, stars: 0}},
    {action: {_: 'messageActionRequestedPeer', button_id: 1, peers: [peerUser(c.user2)]}},
    {action: {_: 'messageActionNewCreatorPending', new_creator_id: c.user2}}
  ]
}, {
  name: 'group-topics',
  scene: 'group',
  drafts: () => [
    {action: {_: 'messageActionTopicCreate', title: 'Trips', icon_color: 0x6FB9F0}},
    {action: {_: 'messageActionTopicEdit', closed: true}},
    {from: 'me', action: {_: 'messageActionTopicEdit', closed: true}},
    {action: {_: 'messageActionTopicEdit', closed: false}},
    {from: 'me', action: {_: 'messageActionTopicEdit', closed: false}},
    {action: {_: 'messageActionTopicEdit', title: 'Trips 2027', icon_emoji_id: '0'}},
    {from: 'me', action: {_: 'messageActionTopicEdit', title: 'Trips 2027', icon_emoji_id: '0'}},
    {action: {_: 'messageActionTopicEdit', title: 'Trips 2027', icon_emoji_id: '5368324170671202286'}},
    {from: 'me', action: {_: 'messageActionTopicEdit', title: 'Trips 2027', icon_emoji_id: '5368324170671202286'}},
    {action: {_: 'messageActionTopicEdit', icon_emoji_id: '0'}},
    {from: 'me', action: {_: 'messageActionTopicEdit', icon_emoji_id: '0'}},
    {action: {_: 'messageActionTopicEdit', title: 'Trips 2027'}},
    {from: 'me', action: {_: 'messageActionTopicEdit', title: 'Trips 2027'}},
    {action: {_: 'messageActionTopicEdit', icon_emoji_id: '5368324170671202286'}},
    {from: 'me', action: {_: 'messageActionTopicEdit', icon_emoji_id: '5368324170671202286'}},
    {action: {_: 'messageActionTopicEdit', hidden: true}},
    {from: 'me', action: {_: 'messageActionTopicEdit', hidden: true}},
    {action: {_: 'messageActionTopicEdit', hidden: false}},
    {from: 'me', action: {_: 'messageActionTopicEdit', hidden: false}}
  ]
}, {
  name: 'group-community',
  scene: 'group',
  drafts: () => [
    {action: {_: 'messageActionChangeCommunity', community_id: 1}},
    {from: 'me', action: {_: 'messageActionChangeCommunity', community_id: 1}},
    {action: {_: 'messageActionChangeCommunity', community_id: 0}},
    {from: 'me', action: {_: 'messageActionChangeCommunity', community_id: 0}},
    {action: {_: 'messageActionGiveawayLaunch', pFlags: {}}},
    {action: {_: 'messageActionGiveawayLaunch', pFlags: {}, stars: 1000}},
    {action: {_: 'messageActionGiveawayResults', pFlags: {}, winners_count: 3, unclaimed_count: 0}},
    {action: {_: 'messageActionGiveawayResults', pFlags: {}, winners_count: 3, unclaimed_count: 1}},
    {action: {_: 'messageActionGiveawayResults', pFlags: {}, winners_count: 0, unclaimed_count: 3}},
    {action: {_: 'messageActionGiveawayResults', pFlags: {stars: true}, winners_count: 0, unclaimed_count: 3}},
    {action: {_: 'messageActionGiveawayResults', pFlags: {}, winners_count: 2, unclaimed_count: 2}}
  ]
}, {
  name: 'channel-service',
  scene: 'channel',
  drafts: (c) => [
    {action: {_: 'messageActionChannelCreate', title: 'News'}},
    {action: {_: 'messageActionChannelEditTitle', title: 'News of the club'}},
    {action: {_: 'messageActionChannelEditPhoto', photo: {_: 'photoEmpty', id: '0'}}},
    {action: {_: 'messageActionChannelEditVideo', photo: {_: 'photoEmpty', id: '0'}}},
    {action: {_: 'messageActionChannelDeletePhoto'}},
    {action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, type: 'started'}},
    {action: {_: 'messageActionGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, duration: 600, type: 'ended'}},
    {action: {_: 'messageActionGroupCallScheduled', call: {_: 'inputGroupCall', id: '1', access_hash: '0'}, schedule_date: c.now + 3 * DAY}},
    {action: {_: 'messageActionSetMessagesTTL', period: DAY}},
    {action: {_: 'messageActionSetMessagesTTL', period: 0}},
    {action: {_: 'messageActionSetChatWallPaper', pFlags: {same: true}, wallpaper: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}},
    {action: {_: 'messageActionPaidMessagesPrice', pFlags: {broadcast_messages_allowed: true}, stars: 10}},
    {action: {_: 'messageActionPaidMessagesPrice', pFlags: {broadcast_messages_allowed: true}, stars: 0}},
    {action: {_: 'messageActionPaidMessagesPrice', pFlags: {}, stars: 0}},
    {action: {_: 'messageActionChatJoinedByRequest'}},
    {from: 'me', action: {_: 'messageActionChatJoinedByRequest'}},
    {action: {_: 'messageActionChangeCommunity', community_id: 1}},
    {action: {_: 'messageActionChangeCommunity', community_id: 0}}
  ]
}, {
  name: 'channel-suggested-posts',
  scene: 'channel',
  drafts: (c) => [
    {message: 'A post for the channel', suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(100), schedule_date: c.now + DAY}},
    {from: 'me', message: 'A post for the channel', suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(100)}},
    {action: {_: 'messageActionSuggestedPostApproval', pFlags: {}, schedule_date: c.now + DAY, price: stars(100)}},
    {action: {_: 'messageActionSuggestedPostApproval', pFlags: {}, schedule_date: c.now - DAY, price: stars(100)}, saved_peer_id: peerUser(c.user)},
    {action: {_: 'messageActionSuggestedPostApproval', pFlags: {rejected: true}, reject_comment: 'Not this week'}},
    {from: 'me', action: {_: 'messageActionSuggestedPostApproval', pFlags: {rejected: true}}},
    {action: {_: 'messageActionSuggestedPostApproval', pFlags: {balance_too_low: true}}},
    {action: {_: 'messageActionSuggestedPostSuccess', price: stars(100)}},
    {action: {_: 'messageActionSuggestedPostRefund', pFlags: {}}, saved_peer_id: peerUser(c.user)}
  ]
}, {
  name: 'channel-giveaways',
  scene: 'channel',
  perShot: 3,
  drafts: (c) => [
    {media: {_: 'messageMediaGiveaway', pFlags: {}, channels: [-c.channel], quantity: 3, months: 3, until_date: c.now + 5 * DAY, countries_iso2: ['DE', 'FR']}},
    {media: {_: 'messageMediaGiveaway', pFlags: {only_new_subscribers: true}, channels: [-c.channel, -c.group], quantity: 1, months: 12, until_date: c.now + 5 * DAY, prize_description: 'Mugs'}},
    {media: {_: 'messageMediaGiveaway', pFlags: {}, channels: [-c.channel], quantity: 5, stars: 5000, until_date: c.now + 5 * DAY}},
    {media: {_: 'messageMediaGiveaway', pFlags: {}, channels: [-c.channel], quantity: 5, stars: 5000, until_date: c.now + 5 * DAY, prize_description: 'Mugs'}},
    {media: {_: 'messageMediaGiveawayResults', pFlags: {}, channel_id: -c.channel, launch_msg_id: 1, winners_count: 5, unclaimed_count: 0, winners: [c.user, c.user2], months: 3, until_date: c.now - DAY}},
    {media: {_: 'messageMediaGiveawayResults', pFlags: {}, channel_id: -c.channel, launch_msg_id: 1, winners_count: 1, unclaimed_count: 0, winners: [c.user], stars: 1000, until_date: c.now - DAY}}
  ]
}, {
  name: 'basic-group',
  scene: 'basic',
  drafts: (c) => [
    {action: {_: 'messageActionChatCreate', title: 'Hiking club', users: [c.user]}},
    {action: {_: 'messageActionChatReturn', users: [c.user]}},
    {from: 'me', action: {_: 'messageActionChatReturnYou', users: [c.myId]}},
    {from: 'me', action: {_: 'messageActionChatCreate', title: 'Hiking club', users: [c.user]}},
    {action: {_: 'messageActionChatMigrateTo', channel_id: -c.group}},
    {from: 'me', message: 'Migrated?', replyTo: 4},
    {action: {_: 'messageActionSetChatWallPaper', pFlags: {same: true}, wallpaper: {_: 'wallPaperNoFile', id: '0', pFlags: {}}}, from: 'peer'},
    {action: {_: 'messageActionDiscussionStarted'}},
    {action: {_: 'messageActionChannelJoined'}}
  ]
}, ...giveawayInfoScreens(), {
  name: 'user-replies',
  scene: 'user',
  drafts: (c) => [
    {media: {_: 'messageMediaUnsupported'}},
    {media: {_: 'messageMediaGeoLive', geo: {_: 'geoPoint', long: 13.4, lat: 52.5, access_hash: '0'}, period: 8 * HOUR}, edit_date: c.now - 120},
    {from: 'me', media: {_: 'messageMediaGeoLive', geo: {_: 'geoPoint', long: 13.4, lat: 52.5, access_hash: '0'}, period: 8 * HOUR}},
    {media: {_: 'messageMediaGiveaway', pFlags: {}, channels: [-c.channel], quantity: 3, months: 3, until_date: c.now + 5 * DAY}},
    {from: 'me', message: 'About this', replyTo: 0},
    {from: 'me', message: 'Where?', replyTo: 1},
    {from: 'me', message: 'Count me in', replyTo: 3},
    {message: 'Is it still on?', replyTo: 2}
  ]
}, {
  name: 'user-relative-dates',
  scene: 'user',
  drafts: (c) => [
    relativeDateMessage([
      ['Now', c.now],
      ['Seconds', c.now - 30],
      ['Minutes', c.now - 5 * 60],
      ['Hours', c.now - 3 * HOUR],
      ['Days', c.now - 3 * DAY],
      ['Weeks', c.now - 14 * DAY],
      ['Months', c.now - 90 * DAY],
      ['Years', c.now - 400 * DAY]
    ]),
    {
      from: 'me',
      ...relativeDateMessage([
        ['Seconds', c.now + 30],
        ['Minutes', c.now + 5 * 60],
        ['Hours', c.now + 3 * HOUR],
        ['Days', c.now + 3 * DAY],
        ['Weeks', c.now + 14 * DAY],
        ['Months', c.now + 90 * DAY],
        ['Years', c.now + 400 * DAY]
      ])
    }
  ]
}, {
  name: 'user-meta-badges',
  scene: 'user',
  perShot: 8,
  drafts: (c) => [
    {from: 'me', message: 'Daily reminder', schedule_repeat_period: DAY},
    {from: 'me', message: 'Weekly standup', schedule_repeat_period: 7 * DAY},
    {from: 'me', message: 'Biweekly sync', schedule_repeat_period: 14 * DAY},
    {from: 'me', message: 'Monthly report', schedule_repeat_period: 30 * DAY},
    {from: 'me', message: 'Quarterly review', schedule_repeat_period: 91 * DAY},
    {from: 'me', message: 'Yearly checkup', schedule_repeat_period: 365 * DAY},
    {message: 'Updated note', pFlags: {ephemeral_anchored: true}, ephemeral_id: 1, ephemeral_receiver_id: c.myId},
    {message: 'Visible only to you', pFlags: {ephemeral: true}, ephemeral_id: 2, ephemeral_receiver_id: c.myId},
    {from: 'me', message: 'Visible only to them', pFlags: {out: true, ephemeral: true}, ephemeral_id: 3, ephemeral_receiver_id: c.user},
    {message: 'Reply to removed post', reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 0x7efffffe, reply_to_msg_deleted: true}}
  ]
}, {
  name: 'self-edited',
  scene: 'self',
  drafts: (c) => [
    {
      message: 'Forwarded note edited later',
      pFlags: {},
      fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: c.now - DAY, from_id: peerUser(c.user)},
      edit_date: c.now - 60
    }
  ]
}, {
  name: 'user-dice-outcomes',
  scene: 'user',
  drafts: () => [
    {from: 'me', media: {_: 'messageMediaDice', value: 6, emoticon: '🎲', game_outcome: {_: 'messageMediaDiceOutcome', stake_ton_amount: '1000000000', ton_amount: '2000000000'}}},
    {from: 'me', media: {_: 'messageMediaDice', value: 1, emoticon: '🎲', game_outcome: {_: 'messageMediaDiceOutcome', stake_ton_amount: '1000000000', ton_amount: '0'}}},
    {media: {_: 'messageMediaDice', value: 6, emoticon: '🎲', game_outcome: {_: 'messageMediaDiceOutcome', stake_ton_amount: '1000000000', ton_amount: '2000000000'}}},
    {media: {_: 'messageMediaDice', value: 1, emoticon: '🎲', game_outcome: {_: 'messageMediaDiceOutcome', stake_ton_amount: '1000000000', ton_amount: '0'}}}
  ]
}, {
  name: 'user-files-misc',
  scene: 'user',
  perShot: 6,
  drafts: (c) => [
    {media: {_: 'messageMediaDocument', pFlags: {}, document: fileDoc('9000000000000000021', 'backup.tar.gz', 2 * 1024 ** 3)}},
    {media: {_: 'messageMediaDocument', pFlags: {}, document: fileDoc('9000000000000000022', 'dataset.bin', 2 * 1024 ** 4)}},
    {media: {_: 'messageMediaDocument', pFlags: {}, document: fileDoc('9000000000000000023', 'archive.img', 2 * 1024 ** 5)}},
    {message: 'const x = 42;', entities: [{_: 'messageEntityPre', offset: 0, length: 13, language: ''}]},
    webPage('telegram_stickerset', 'Custom emoji pack', {
      attributes: [{_: 'webPageAttributeStickerSet', pFlags: {emojis: true}, stickers: []}]
    }),
    {media: {_: 'messageMediaUnknown'}},
    {date: c.now - 5, edit_date: c.now - 5, media: {_: 'messageMediaGeoLive', geo: {_: 'geoPoint', long: 13.4, lat: 52.5, access_hash: '0'}, period: 15 * 60}},
    {media: {_: 'messageMediaContact', phone_number: '+99966123458', first_name: 'Clara', last_name: 'Novak', vcard: '', user_id: FAKE_NON_CONTACT_USER_ID}}
  ]
}, {
  name: 'user-payments-extra',
  scene: 'user',
  perShot: 4,
  drafts: (c) => [
    {media: {_: 'messageMediaInvoice', pFlags: {}, title: 'Photo pack', description: 'Preview', currency: 'USD', total_amount: 500, start_param: '', extended_media: {_: 'messageExtendedMediaPreview', pFlags: {}, w: 400, h: 300}}},
    {
      media: {_: 'messageMediaInvoice', pFlags: {}, title: 'Coffee beans', description: 'A pack of 250 g', currency: 'USD', total_amount: 1250, start_param: '', receipt_msg_id: 1},
      reply_markup: {_: 'replyInlineMarkup', rows: [{_: 'keyboardButtonRow', buttons: [{_: 'keyboardButton', text: 'Pay $12.50', type: {_: 'inlineButtonTypeBuy'}}]}]}
    },
    {action: {_: 'messageActionGiftCode', pFlags: {}, days: 7, slug: 'abc', boost_peer: peerChannel(c.channel)}},
    {action: {_: 'messageActionGiftCode', pFlags: {}, days: 90, slug: 'abc', currency: 'USD', amount: 499}},
    {date: c.now, action: {_: 'messageActionNoForwardsRequest', pFlags: {}, prev_value: true, new_value: false}},
    {action: {_: 'messageActionSuggestProfilePhoto', photo: inlinePhoto('900001')}},
    {from: 'me', action: {_: 'messageActionSuggestProfilePhoto', photo: inlinePhoto('900002')}}
  ]
}, {
  name: 'user-suggested-extra',
  scene: 'user',
  drafts: () => [
    {message: 'Original post', suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(100)}},
    {message: 'Adjusted wording', replyTo: 0, suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(120)}},
    {from: 'me', message: 'Counter proposal', replyTo: 0, suggested_post: {_: 'suggestedPost', pFlags: {}, price: stars(80)}},
    {from: 'me', action: {_: 'messageActionSuggestedPostApproval', pFlags: {rejected: true}}},
    {action: {_: 'messageActionSuggestedPostRefund', pFlags: {}}, saved_peer_id: peerUser(HIDDEN_PEER_ID)}
  ]
}, {
  name: 'group-extra',
  scene: 'group',
  drafts: (c) => [
    {hidden: true, action: {_: 'messageActionChannelMigrateFrom', title: 'Old club', chat_id: -c.basic}},
    {hidden: true, from: 'me', action: {_: 'messageActionChatCreate', title: 'Hiking club', users: [c.user]}},
    {hidden: true, peerId: -FAKE_MONOFORUM_CHANNEL_ID, peer_id: peerChannel(-FAKE_MONOFORUM_CHANNEL_ID), action: {_: 'messageActionChannelCreate', title: 'Direct Messages'}},
    {
      fromId: c.channel,
      from_id: peerChannel(c.channel),
      fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: c.now - 60, from_id: peerChannel(c.channel), channel_post: 5},
      views: 42,
      message: 'Announcement from the linked channel'
    },
    {from: 'peer', action: {_: 'messageActionChangeCommunity', community_id: FAKE_COMMUNITY_ID}},
    {action: {_: 'messageActionChatJoinedViaCommunity', community_id: FAKE_COMMUNITY_ID}},
    {from: 'me', message: 'After migration', replyTo: 0},
    {from: 'me', message: 'Since day one', replyTo: 1},
    {from: 'me', message: 'Direct messages created', replyTo: 2}
  ]
}, {
  name: 'user-rich-previews',
  scene: 'user',
  drafts: () => {
    const richDocs = [
      richPreviewDraft({_: 'pageBlockMath', text: {_: 'textPlain', text: 'E = mc^2'}}),
      richPreviewDraft({_: 'pageBlockTable', pFlags: {}, title: {_: 'textEmpty'}, rows: []}),
      richPreviewDraft({_: 'pageBlockDocument', document_id: '9000000000000000029'}, [fileDoc('9000000000000000029', '', 1024)]),
      richPreviewDraft({_: 'pageBlockCollage', items: [], caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}),
      richPreviewDraft({_: 'pageBlockSlideshow', items: [], caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}),
      richPreviewDraft({_: 'pageBlockUnsupported'})
    ];
    return [
      ...richDocs.map((draft) => ({hidden: true, ...draft})),
      ...richDocs.map((_, idx): Draft => ({from: 'me', message: 'Preview ' + (idx + 1), replyTo: idx}))
    ];
  }
}, {
  name: 'user-stories',
  scene: 'user',
  perShot: 5,
  drafts: (c) => [
    {media: {_: 'messageMediaStory', pFlags: {via_mention: true}, peer: peerUser(c.user), id: EXPIRED_STORY_ID}},
    {media: {_: 'messageMediaStory', pFlags: {via_mention: true}, peer: peerUser(c.myId), id: EXPIRED_STORY_ID}},
    {media: {_: 'messageMediaStory', pFlags: {via_mention: true}, peer: peerUser(c.user), id: LIVE_STORY_ID}},
    {media: {_: 'messageMediaStory', pFlags: {via_mention: true}, peer: peerUser(c.myId), id: LIVE_STORY_ID}},
    {media: {_: 'messageMediaStory', pFlags: {}, peer: peerUser(c.user), id: EXPIRED_STORY_ID}},
    {media: {_: 'messageMediaStory', pFlags: {}, peer: peerUser(c.user), id: LIVE_STORY_ID}},
    {
      media: {_: 'messageMediaStory', pFlags: {}, peer: peerUser(c.user), id: LIVE_STORY_ID},
      fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: c.now - DAY, post_author: 'Anna'}
    },
    {message: 'Missed your story', reply_to: {_: 'messageReplyStoryHeader', peer: peerUser(c.user), story_id: EXPIRED_STORY_ID}},
    {message: 'Nice view!', reply_to: {_: 'messageReplyStoryHeader', peer: peerUser(c.user), story_id: LIVE_STORY_ID}}
  ]
}, {
  name: 'user-transcription-errors',
  scene: 'user',
  drafts: () => {
    const voice = (id: string): Draft => ({
      media: {
        _: 'messageMediaDocument',
        pFlags: {voice: true},
        document: {
          ...doc('voice', [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 12}]),
          duration: 12,
          id
        }
      }
    });
    return [
      voice('9000000000000000031'),
      voice('9000000000000000032'),
      voice('9000000000000000033'),
      voice('9000000000000000034'),
      voice('9000000000000000035')
    ];
  },
  afterShow: {
    kind: 'transcribeErrors',
    items: [
      {index: 0, failure: {reason: 'too-long'}},
      {index: 1, failure: {reason: 'language', languageName: 'Japanese'}},
      {index: 2, failure: {reason: 'language'}},
      {index: 3, failure: {reason: 'failed'}},
      {index: 4, cloud: true}
    ]
  }
}, {
  name: 'user-polls-extra',
  scene: 'user',
  drafts: () => [
    {media: poll('Any other ideas?', {open_answers: true}, ['Coffee', 'Tea'])},
    {media: poll('Who is coming?', {creator: true}, ['Yes', 'No'])},
    {media: poll('Pick days', {multiple_choice: true}, ['Monday', 'Tuesday', 'Friday'])},
    {media: answeredPoll(true)}
  ],
  afterShow: {kind: 'pollExtra', selectIndex: 2, quizIndex: 3}
}, {
  name: 'poll-restricted-subscribers',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.toast'],
  drafts: () => [{media: poll('Subscriber poll', {subscribers_only: true})}],
  afterShow: {kind: 'pollRestricted', restriction: 'subscribersOnly'}
}, {
  name: 'poll-restricted-subscribers-channel',
  scene: 'channel',
  roots: ['#column-center .chat.active .bubbles', '.toast'],
  drafts: () => [{media: poll('Channel subscriber poll', {subscribers_only: true})}],
  afterShow: {kind: 'pollRestricted', restriction: 'subscribersOnly'}
}, {
  name: 'poll-restricted-recent',
  scene: 'channel',
  roots: ['#column-center .chat.active .bubbles', '.toast'],
  drafts: () => [{media: poll('Recent member poll', {subscribers_only: true})}],
  afterShow: {kind: 'pollRestricted', restriction: 'subscribersJoinedTooRecently'}
}, {
  name: 'poll-restricted-countries',
  scene: 'channel',
  roots: ['#column-center .chat.active .bubbles', '.toast'],
  drafts: () => [{media: poll('Regional poll', {})}],
  afterShow: {kind: 'pollRestricted', restriction: 'countries'}
}, {
  name: 'poll-restricted-countries-list',
  scene: 'channel',
  roots: ['#column-center .chat.active .bubbles', '.toast'],
  drafts: () => {
    const base = poll('European poll', {});
    base.poll.countries_iso2 = ['DE', 'FR'];
    return [{media: base}];
  },
  afterShow: {kind: 'pollRestricted', restriction: 'countries'}
}, {
  name: 'user-summary',
  scene: 'user',
  drafts: announcement,
  afterShow: {kind: 'summarize', mode: 'ok'}
}, {
  name: 'user-summary-limited',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.tooltip'],
  drafts: announcement,
  afterShow: {kind: 'summarize', mode: 'limited'}
}, {
  name: 'user-factcheck-tooltip',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.tooltip'],
  drafts: () => [{
    message: 'The moon landing was staged.',
    factcheck: {_: 'factCheck', pFlags: {}, country: 'US', text: text('This claim is false: there were six crewed landings.'), hash: '1'}
  }],
  afterShow: {kind: 'factcheckTooltip'}
}, {
  name: 'user-dice-tooltip',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.tooltip'],
  drafts: () => [{media: {_: 'messageMediaDice', value: 6, emoticon: '🎲'}}],
  afterShow: {kind: 'diceTooltip', canSend: true}
}, {
  name: 'user-dice-tooltip-cantsend',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.tooltip'],
  drafts: () => [{media: {_: 'messageMediaDice', value: 6, emoticon: '🎲'}}],
  afterShow: {kind: 'diceTooltip', canSend: false}
}, {
  name: 'user-widget-network',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '.tooltip'],
  drafts: () => [{
    media: {
      _: 'messageMediaWidget',
      pFlags: {can_query: true},
      payload: WIDGET_HTML_ZLIB,
      width: 240,
      height: 80
    }
  }],
  afterShow: {kind: 'widgetNetworkTooltip'}
}, {
  name: 'channel-sponsored',
  scene: 'channel',
  drafts: () => [],
  afterShow: {kind: 'sponsored'}
}, {
  name: 'suggested-post-reject-popup',
  scene: 'channel',
  roots: ['.popup'],
  drafts: suggestedPost,
  afterShow: {kind: 'suggestedPostPopup', mode: 'reject'}
}, {
  name: 'suggested-post-accept-popup',
  scene: 'channel',
  roots: ['.popup'],
  drafts: suggestedPost,
  afterShow: {kind: 'suggestedPostPopup', mode: 'accept'}
}, {
  name: 'user-calendar-clear',
  scene: 'user',
  roots: ['.popup'],
  drafts: () => [{message: 'Calendar clear history check'}],
  afterShow: {kind: 'calendarClear'}
}, {
  name: 'user-a11y-media',
  scene: 'user',
  roots: ['#column-center .chat.active .bubbles', '#skip-to-content'],
  drafts: () => [
    {media: {_: 'messageMediaDocument', pFlags: {}, document: fileDoc('9000000000000000041', 'archive.zip', 50000, 'application/zip')}},
    {media: {_: 'messageMediaDocument', pFlags: {}, document: fileDoc('9000000000000000042', 'manual.pdf', 50000, 'application/pdf', 'pdf')}},
    {media: {_: 'messageMediaPhoto', pFlags: {spoiler: true}, photo: inlinePhoto('900003')}}
  ],
  afterShow: {kind: 'a11yMedia'}
}, {
  name: 'placeholder-saved',
  scene: 'self',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'saved'}
}, {
  name: 'placeholder-no-scheduled',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'noScheduledMessages'}
}, {
  name: 'placeholder-welcome',
  scene: 'group',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'welcome'}
}, {
  name: 'welcome-preview',
  scene: 'group',
  drafts: () => [{message: 'Welcome to the hiking club! Our next walk is on Sunday.'}],
  afterShow: {kind: 'welcomePreview'}
}, {
  name: 'placeholder-restricted-channel',
  scene: 'channel',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'restrictedChannel'}
}, {
  name: 'placeholder-sensitive-channel',
  scene: 'channel',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'sensitiveChannel'}
}, {
  name: 'placeholder-restricted-user',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'restrictedUser'}
}, {
  name: 'placeholder-business-intro',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'businessIntro'}
}, {
  name: 'placeholder-business-intro-sticker',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'businessIntroSticker'}
}, {
  name: 'placeholder-premium-required',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'premiumRequired'}
}, {
  name: 'placeholder-paid-messages',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'paidMessages'}
}, {
  name: 'placeholder-direct-messages',
  scene: 'channel',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'directMessages'}
}, {
  name: 'placeholder-paid-direct-messages',
  scene: 'channel',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'paidDirectMessages'}
}, {
  name: 'placeholder-topic',
  scene: 'group',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'topic'}
}, {
  name: 'placeholder-admin-logs',
  scene: 'group',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'adminLogs'}
}, {
  name: 'placeholder-bot-info',
  scene: 'bot',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'botInfo'}
}, {
  name: 'placeholder-botforum',
  scene: 'bot',
  drafts: () => [{message: 'How can I help you today?'}],
  afterShow: {kind: 'placeholder', type: 'botforum'}
}, {
  name: 'placeholder-unknown-user',
  scene: 'user',
  drafts: () => [],
  afterShow: {kind: 'placeholder', type: 'unknownUser'}
}, {
  name: 'user-translation-menu',
  scene: 'user',
  roots: ['.pinned-translation', '.btn-menu'],
  drafts: spanishMessages,
  afterShow: {kind: 'translationBar', mode: 'menu'}
}, {
  name: 'user-translation-original',
  scene: 'user',
  roots: ['.pinned-translation'],
  drafts: spanishMessages,
  afterShow: {kind: 'translationBar', mode: 'original'}
}, {
  name: 'reactions-tag-premium',
  scene: 'self',
  roots: ['.btn-menu-reactions-container'],
  drafts: () => [{message: 'Saved note for tag menu'}],
  afterShow: {kind: 'reactionsMenu', mode: 'tagPremium'}
}, {
  name: 'reactions-effects',
  scene: 'user',
  roots: ['.emoji-dropdown', '.btn-menu-reactions-container'],
  drafts: () => [{message: 'Message for effects menu'}],
  afterShow: {kind: 'reactionsMenu', mode: 'effects'}
}, {
  name: 'reactions-clear-recent',
  scene: 'user',
  roots: ['.popup'],
  drafts: () => [{message: 'Message for recent reactions'}],
  afterShow: {kind: 'reactionsMenu', mode: 'clearRecent'}
}, {
  name: 'reaction-context-show-all',
  scene: 'group',
  roots: ['#column-center .chat.active .bubbles', '.reaction-context-menu'],
  drafts: () => [{
    message: 'Popular announcement',
    reactions: {
      _: 'messageReactions',
      pFlags: {can_see_list: true},
      results: [{_: 'reactionCount', pFlags: {}, reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 8}]
    }
  }],
  afterShow: {kind: 'reactionContextShowAll'}
}, {
  name: 'context-custom-emoji',
  scene: 'user',
  roots: ['.emoji-dropdown', '.btn-menu'],
  drafts: () => [],
  afterShow: {kind: 'stickersContext', mode: 'customEmoji'}
}, {
  name: 'context-gif',
  scene: 'user',
  roots: ['.emoji-dropdown', '.btn-menu'],
  drafts: () => [],
  afterShow: {kind: 'stickersContext', mode: 'gif'}
}, {
  name: 'context-sticker',
  scene: 'user',
  roots: ['.emoji-dropdown', '.btn-menu'],
  drafts: () => [],
  afterShow: {kind: 'stickersContext', mode: 'sticker'}
}, {
  name: 'context-emoji-status',
  scene: 'user',
  roots: ['.emoji-dropdown', '.btn-menu'],
  drafts: () => [],
  afterShow: {kind: 'stickersContext', mode: 'emojiStatus'}
}, {
  name: 'topbar-status-replies',
  scene: 'user',
  roots: ['.chat-info'],
  drafts: () => [],
  afterShow: {kind: 'topbarStatus', mode: 'replies'}
}, {
  name: 'topbar-status-support',
  scene: 'user',
  roots: ['.chat-info'],
  drafts: () => [],
  afterShow: {kind: 'topbarStatus', mode: 'support'}
}, {
  name: 'topbar-status-week',
  scene: 'user',
  roots: ['.chat-info'],
  drafts: () => [],
  afterShow: {kind: 'topbarStatus', mode: 'week'}
}, {
  name: 'topbar-status-kicked',
  scene: 'user',
  roots: ['.chat-info'],
  drafts: () => [],
  afterShow: {kind: 'topbarStatus', mode: 'kicked'}
}, {
  name: 'forum-all-messages',
  scene: 'bot',
  roots: ['#column-left'],
  drafts: () => [],
  afterShow: {kind: 'forumAllMessages'}
}, {
  name: 'chatlist-draft',
  scene: 'user',
  roots: ['#folders-container'],
  drafts: () => [],
  afterShow: {kind: 'chatlistDraft'}
}, {
  name: 'profile-business-hours',
  scene: 'user',
  roots: ['#column-right'],
  drafts: () => [],
  afterShow: {kind: 'businessHoursNextDay'}
}, {
  name: 'settings-languages-count',
  scene: 'user',
  roots: ['#column-left'],
  drafts: () => [],
  afterShow: {kind: 'languagesCount'}
}, {
  name: 'sessions-fresh-reset',
  scene: 'user',
  roots: ['#column-left', '.toast'],
  drafts: () => [],
  afterShow: {kind: 'sessionsFreshReset'}
}, {
  name: 'paid-media-purchased',
  scene: 'user',
  roots: ['.tooltip.chat-toast'],
  drafts: () => [{
    media: {
      _: 'messageMediaPaidMedia',
      stars_amount: 50,
      extended_media: [{_: 'messageExtendedMediaPreview', pFlags: {}, w: 400, h: 300, thumb: {_: 'photoCachedSize', type: 'm', w: 200, h: 150, bytes: FAKE_JPEG_BYTES}}]
    }
  }],
  afterShow: {kind: 'paidMediaPurchased'}
}];
