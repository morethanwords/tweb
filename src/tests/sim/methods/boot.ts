import type {AvailableReaction, Document, InputPrivacyRule, InputStickerSet, JSONValue, PrivacyRule, Reaction, StickerSet} from '@layer';
import Countries from '../../../countries.ts';
import {isChannelKey, newestFirst, peerNumber, raise, toPeer, type Account, type PeerKey} from '../world.ts';
import {filesOf} from '../media.ts';
import {answerUpdates, defineMethods, definePublicMethods, packUpdates, readablePeer, renderMessages, withPeers, type Method, type MethodContext, type Params, type SimServer} from '../server.ts';

/*
 * What the client asks for around the messages: on its start, on the sign-in page, in a chat, a profile and the settings.
 * What the world has nothing of is answered as empty; a setting is remembered per account.
 */

const HOUR = 3600;
const DAY = 24 * HOUR;
const DC_IDS = [1, 2, 3, 4, 5];
const DEFAULT_REACTION = '❤';

const NO_PEERS = {chats: [] as any[], users: [] as any[]};
const always = <T>(value: T): Method => () => value;

// * what an account has set

type Settings = {
  privacy: Map<string, PrivacyRule[]>,
  globalPrivacy: any,
  sensitive: boolean,
  accountTTL: number,
  historyTTL: number,
  contactSignUpSilent: boolean,
  reactionsNotify: any,
  defaultReaction: Reaction
};

const settingsOf = ({server, userId}: MethodContext): Settings => {
  const all = server.feature('settings', () => new Map<number, Settings>());
  let settings = all.get(userId);
  if(!settings) {
    settings = {
      privacy: new Map(),
      globalPrivacy: {_: 'globalPrivacySettings', pFlags: {}},
      sensitive: false,
      accountTTL: 548,
      historyTTL: 0,
      contactSignUpSilent: false,
      reactionsNotify: {
        _: 'reactionsNotifySettings', messages_notify_from: {_: 'reactionNotificationsFromAll'}, stories_notify_from: {_: 'reactionNotificationsFromAll'},
        poll_votes_notify_from: {_: 'reactionNotificationsFromAll'}, sound: {_: 'notificationSoundDefault'}, show_previews: true
      },
      defaultReaction: {_: 'reactionEmoji', emoticon: DEFAULT_REACTION}
    };
    all.set(userId, settings);
  }

  return settings;
};

const CONTACTS_ONLY_KEYS = new Set(['PhoneNumber', 'PhoneP2P', 'Birthday']);

/** `inputPrivacyKeyPhoneCall` → `PhoneCall`: the same names go with `privacyKey` in an update */
const privacyKeyOf = (params: Params) => {
  const name = /^inputPrivacyKey(\w+)$/.exec(params.key?._)?.[1];
  return name ?? raise(400, 'PRIVACY_KEY_INVALID');
};

function answerPrivacy({world, userId}: MethodContext, rules: PrivacyRule[]) {
  const userIds = rules.flatMap((rule) => 'users' in rule ? rule.users.map(Number) : []);
  const chatIds = rules.flatMap((rule) => 'chats' in rule ? rule.chats.map(Number) : []);
  return {
    _: 'account.privacyRules', rules, users: userIds.map((id) => world.renderUser(userId, id)),
    chats: chatIds.map((id) => world.renderChat(userId, world.groups.has(id) ? `g${id}` : `c${id}`))
  };
}

export function savePrivacyRule({world, userId}: MethodContext, rule: InputPrivacyRule): PrivacyRule {
  const _ = rule._.replace(/^inputPrivacyValue/, 'privacyValue');
  if('users' in rule) return {_, users: rule.users.map((user) => peerNumber(world.resolve(userId, user)))} as PrivacyRule;
  return ('chats' in rule ? {_, chats: rule.chats} : {_}) as PrivacyRule;
}

// * files

/** The smallest picture and animation there may be, for the documents given out here */
const WEBP = 'UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==';
const TGS = 'H4sIAAAAAAACA41Sy4rDMAz8lzmLILtNWfQrxYfsJm1DHwm22aUE/3uRE9LNpoU9+KGRRjMyHhCPAWII3xCURVlYEA4esmNC20OY0PVj+AMpjSWcpvN2hQCEuq5zXRVCEwNk7wiX6t54vQ9z' +
  'ur3VWSneIdsnO/iMngNkQKdblcvPEMOcCH6BKdIvkL0td6SLXSKFf+eYeMTDEjfMNC2XlNblVDhVfTPaVps4ehDa+ASaC1b6rxU2lmljc/eJe1Du1x8fxMUHcWHJaI8385u5R/Rv9av/uJpnfvWua/Xkklv9gxBz' +
  '+HlVlksPKsjEZEQCAAA=';

const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const FILES = {webp: fromBase64(WEBP), tgs: fromBase64(TGS)};
const FIRST_DOCUMENT_ID = 5_000_000_000;

function storeDocument(server: SimServer, id: number, kind: keyof typeof FILES, alt: string): Document.document {
  const bytes = FILES[kind], mimeType = kind === 'webp' ? 'image/webp' : 'application/x-tgsticker';
  const object: Document.document = {
    _: 'document', pFlags: {}, id, access_hash: `${id * 7}`, file_reference: new Uint8Array([1, 2, 3, 4]), date: 1640995200,
    mime_type: mimeType, size: bytes.length, dc_id: 2, attributes: [
      {_: 'documentAttributeImageSize', w: kind === 'webp' ? 1 : 512, h: kind === 'webp' ? 1 : 512},
      {_: 'documentAttributeSticker', pFlags: {}, alt, stickerset: {_: 'inputStickerSetEmpty'}},
      {_: 'documentAttributeFilename', file_name: kind === 'webp' ? 'sticker.webp' : 'AnimatedSticker.tgs'}
    ]
  };
  filesOf(server).set(String(id), {object, bytes, mimeType, thumbs: new Map(), expiredReferences: new Set()});
  return object;
}

// * reactions and stickers

const REACTIONS_HASH = 1;
const REACTIONS = Object.entries({
  '👍': 'Thumbs Up', '👎': 'Thumbs Down', '❤': 'Red Heart', '🔥': 'Fire', '🥰': 'Smiling Face with Hearts', '👏': 'Clapping Hands',
  '😁': 'Beaming Face', '🤔': 'Thinking Face', '🤯': 'Exploding Head', '😱': 'Screaming Face', '😢': 'Crying Face', '🎉': 'Party Popper',
  '🙏': 'Folded Hands', '👌': 'OK Hand', '💯': 'Hundred Points', '🤣': 'Rolling on the Floor Laughing'
});
const REACTION_ANIMATIONS = [
  'appear_animation', 'select_animation', 'activate_animation', 'effect_animation', 'around_animation', 'center_icon'
] as const;

/** Of each server its own: a file's reference may be expired there */
const reactionsOf = (server: SimServer) => server.feature('availableReactions', () => REACTIONS.map(([reaction, title], idx) => {
  const firstId = FIRST_DOCUMENT_ID + idx * (REACTION_ANIMATIONS.length + 1);
  return {
    _: 'availableReaction', pFlags: {}, reaction, title, static_icon: storeDocument(server, firstId, 'webp', reaction),
    ...Object.fromEntries(REACTION_ANIMATIONS.map((name, idx) => [name, storeDocument(server, firstId + idx + 1, 'tgs', reaction)]))
  } as AvailableReaction;
}));

const giveReactions: Method = (_, params) => {
  if(+params.hash === REACTIONS_HASH) return {_: 'messages.reactionsNotModified'};
  const reactions = REACTIONS.slice(0, params.limit || undefined).map(([reaction]) => ({_: 'reactionEmoji', emoticon: reaction}));
  return {_: 'messages.reactions', hash: REACTIONS_HASH, reactions};
};

/** The sets the server has under a name of the API's own. They exist, with nothing in them: the client then shows a plain emoji */
const SYSTEM_SETS: {[input: string]: Pick<StickerSet.stickerSet, 'title' | 'short_name' | 'pFlags'>} = {
  inputStickerSetAnimatedEmoji: {title: 'Animated Emoji', short_name: 'AnimatedEmojies', pFlags: {official: true}},
  inputStickerSetAnimatedEmojiAnimations: {title: 'Emoji Animations', short_name: 'EmojiAnimations', pFlags: {official: true}},
  inputStickerSetPremiumGifts: {title: 'Premium Gifts', short_name: 'PremiumGifts', pFlags: {official: true}},
  inputStickerSetEmojiGenericAnimations: {title: 'Generic Animations', short_name: 'EmojiGenericAnimations', pFlags: {official: true}},
  inputStickerSetEmojiDefaultStatuses: {title: 'Statuses', short_name: 'StatusEmoji', pFlags: {official: true, emojis: true}},
  inputStickerSetEmojiChannelDefaultStatuses: {title: 'Channel Statuses', short_name: 'ChannelStatusEmoji', pFlags: {official: true, emojis: true}},
  inputStickerSetEmojiDefaultTopicIcons: {title: 'Topic Icons', short_name: 'Topics', pFlags: {official: true, emojis: true}},
  inputStickerSetTonGifts: {title: 'Ton Gifts', short_name: 'TonGifts', pFlags: {official: true}},
  inputStickerSetDice: {title: 'Dice', short_name: 'AnimatedDices', pFlags: {official: true}}
};

function findSystemSet(input: InputStickerSet) {
  const index = Object.entries(SYSTEM_SETS).findIndex(([name, {short_name}], idx) =>
    input._ === 'inputStickerSetShortName' ? input.short_name.toLowerCase() === short_name.toLowerCase() :
    input._ === 'inputStickerSetID' ? +input.id === idx + 1 :
    input._ === name);
  if(index === -1) return raise(400, 'STICKERSET_INVALID');
  return {_: 'stickerSet', id: index + 1, access_hash: `${index + 1}`, count: 0, hash: 0, ...Object.values(SYSTEM_SETS)[index]};
}

// * the configs

const APP_CONFIG_HASH = 1;
export const APP_CONFIG = {
  about_length_limit_default: 70,
  about_length_limit_premium: 140,
  aicompose_tone_examples_num: 3,
  aicompose_tone_prompt_length_max: 1024,
  aicompose_tone_saved_limit_default: 5,
  aicompose_tone_saved_limit_premium: 20,
  aicompose_tone_title_length_max: 12,
  authorization_autoconfirm_period: 7 * DAY,
  autoarchive_setting_available: true,
  autologin_domains: [] as string[],
  boosts_channel_level_max: 100,
  boosts_per_sent_gift: 3,
  bot_allowed_suffixes: ['bot'],
  bot_verification_description_length_limit: 70,
  business_chat_links_limit: 100,
  business_promo_order: [
    'business_location', 'business_hours', 'quick_replies', 'greeting_message', 'away_message', 'business_links', 'business_intro', 'business_bots'
  ],
  caption_length_limit_default: 1024,
  caption_length_limit_premium: 4096,
  channel_autotranslation_level_min: 3,
  channel_restrict_sponsored_level_min: 50,
  channels_limit_default: 500,
  channels_limit_premium: 1000,
  channels_public_limit_default: 10,
  channels_public_limit_premium: 20,
  chat_read_mark_expire_period: 7 * DAY,
  chat_read_mark_size_threshold: 100,
  chatlist_invites_limit_default: 3,
  chatlist_invites_limit_premium: 100,
  chatlist_update_period: HOUR,
  chatlists_joined_limit_default: 2,
  chatlists_joined_limit_premium: 20,
  conference_call_size_limit: 200,
  dialog_filters_chats_limit_default: 100,
  dialog_filters_chats_limit_premium: 200,
  dialog_filters_enabled: true,
  dialog_filters_limit_default: 10,
  dialog_filters_limit_premium: 30,
  dialogs_folder_pinned_limit_default: 100,
  dialogs_folder_pinned_limit_premium: 200,
  dialogs_pinned_limit_default: 5,
  dialogs_pinned_limit_premium: 10,
  emojies_send_dice: ['🎲', '🎯', '🏀', '⚽', '⚽️', '🎰', '🎳'],
  emojies_sounds: {},
  ephemeral_welcome_messages_max: 5,
  forum_upgrade_participants_min: 0,
  fragment_prefixes: ['888'],
  giveaway_add_peers_max: 10,
  giveaway_boosts_per_premium: 4,
  giveaway_countries_max: 10,
  giveaway_gifts_purchase_available: true,
  giveaway_period_max: 31 * DAY,
  group_emoji_stickers_level_min: 4,
  groupcall_video_participants_max: 1000,
  hidden_members_group_size_min: 100,
  ignore_restriction_reasons: [] as string[],
  intro_description_length_limit: 70,
  intro_title_length_limit: 32,
  message_animated_emoji_max: 100,
  message_typing_draft_ttl: 10,
  need_age_video_verification: false,
  news_feed: 'enabled',
  no_forwards_request_expire_period: DAY,
  passkeys_account_passkeys_max: 5,
  pm_read_date_expire_period: 7 * DAY,
  poll_answers_max: 12,
  poll_close_period_max: 2628000,
  poll_countries_max: 12,
  premium_bot_username: 'PremiumBot',
  premium_promo_order: [
    'stories', 'more_upload', 'double_limits', 'last_seen', 'voice_to_text', 'faster_download', 'translations', 'animated_emoji', 'emoji_status', 'saved_tags',
    'peer_colors', 'wallpapers', 'message_privacy', 'advanced_chat_management', 'no_ads', 'infinite_reactions', 'premium_stickers', 'business', 'effects', 'todo'
  ],
  premium_purchase_blocked: false,
  quote_length_max: 1024,
  reactions_in_chat_max: 100,
  reactions_uniq_max: 11,
  reactions_user_max_default: 1,
  reactions_user_max_premium: 3,
  recommended_channels_limit_default: 10,
  recommended_channels_limit_premium: 100,
  rich_message_posting: 'enabled',
  saved_dialogs_pinned_limit_default: 5,
  saved_dialogs_pinned_limit_premium: 100,
  saved_gifs_limit_default: 200,
  saved_gifs_limit_premium: 400,
  settings_display_passkeys: true,
  stargifts_convert_period_max: 90 * DAY,
  stargifts_message_length_max: 128,
  stargifts_pinned_to_top_limit: 6,
  stars_gifts_enabled: true,
  stars_paid_message_commission_permille: 850,
  stars_paid_post_amount_max: 25000,
  stars_paid_reaction_amount_max: 10000,
  stars_purchase_blocked: false,
  stars_stargift_resale_amount_max: 100000,
  stars_stargift_resale_amount_min: 125,
  stars_stargift_resale_commission_permille: 800,
  stars_subscription_amount_max: 10000,
  stars_suggested_post_amount_max: 100000,
  stars_suggested_post_amount_min: 5,
  stars_suggested_post_commission_permille: 850,
  stars_usd_sell_rate_x1000: 2000,
  stars_usd_withdraw_rate_x1000: 1300,
  stickers_faved_limit_default: 5,
  stickers_faved_limit_premium: 10,
  stories_pinned_to_top_count_max: 3,
  stories_posting: 'enabled',
  stories_stealth_cooldown_period: 3 * HOUR,
  stories_stealth_future_period: 25 * 60,
  stories_stealth_past_period: 5 * 60,
  story_viewers_expire_period: DAY,
  telegram_antispam_group_size_min: 100,
  todo_item_length_max: 64,
  todo_items_max: 30,
  todo_title_length_max: 32,
  ton_blockchain_explorer_url: 'https://tonviewer.com/',
  ton_stargift_resale_amount_max: 100000000000000,
  ton_stargift_resale_amount_min: 250000000,
  ton_stargift_resale_commission_permille: 800,
  ton_usd_rate: 3,
  topics_pinned_limit: 5,
  translations_auto_enabled: 'enabled',
  translations_manual_enabled: 'enabled',
  upload_max_fileparts_default: 4000,
  upload_max_fileparts_premium: 8000,
  upload_premium_speedup_download: 10,
  upload_premium_speedup_notify_period: HOUR,
  upload_premium_speedup_upload: 10,
  url_auth_domains: [] as string[],
  web_app_allowed_protocols: ['http', 'https'],
  whitelisted_domains: ['telegram.org', 'telegram.me', 'telegra.ph', 't.me', 'graph.org']
};

type LimitName = {[K in keyof typeof APP_CONFIG]: K extends `${infer Name}_default` ? Name : never}[keyof typeof APP_CONFIG];

/** The limit of the app's own config, so that what the client allows is what the server takes */
export function limitOf({premium}: Account, name: LimitName) {
  return APP_CONFIG[`${name}_${premium ? 'premium' : 'default'}` as keyof typeof APP_CONFIG] as number;
}

type Plain = string | number | boolean | Plain[] | {[key: string]: Plain};

function toJSONValue(value: Plain): JSONValue {
  if(typeof(value) === 'string') return {_: 'jsonString', value};
  if(typeof(value) === 'number') return {_: 'jsonNumber', value};
  if(typeof(value) === 'boolean') return {_: 'jsonBool', value};
  if(Array.isArray(value)) return {_: 'jsonArray', value: value.map(toJSONValue)};
  return {_: 'jsonObject', value: Object.entries(value).map(([key, item]) => ({_: 'jsonObjectValue', key, value: toJSONValue(item)}))};
}

/** Accent colors 0-6 are the client's own and come with no palette */
const PEER_COLORS: [light: number[], dark: number[]][] = [
  [[0xE15052, 0xF9AE63], [0xFF9380, 0x992F37]],
  [[0xE0802B, 0xFAC534], [0xECB04E, 0xC35714]],
  [[0xA05FF3, 0xF48FFF], [0xC697FF, 0x5E31C8]],
  [[0x27A910, 0xA7DC57], [0xA7EB6E, 0x167E2D]],
  [[0x27ACCE, 0x82E8D6], [0x40D8D0, 0x045C7F]],
  [[0x3391D4, 0x7DD3F0], [0x52BFFF, 0x0B5494]],
  [[0xDD4371, 0xFFBE9F], [0xFF86A6, 0x8E366E]]
];
const PROFILE_COLORS = [0xBA5650, 0xC27C3E, 0x956AC8, 0x49A355, 0x3E97AD, 0x5A8FBB, 0xB85378, 0x7F8B95];

const COLORS_HASH = 1;
const peerColor = (color: Params) => ({_: 'help.peerColorOption', pFlags: {}, ...color});
const colorSet = (colors: number[]) => ({_: 'help.peerColorSet', colors});
const profileColorSet = (color: number) => ({_: 'help.peerColorProfileSet', palette_colors: [color], bg_colors: [color], story_colors: [color, color]});
const giveColors = (colors: any[]): Method => (_, params) =>
  +params.hash === COLORS_HASH ? {_: 'help.peerColorsNotModified'} : {_: 'help.peerColors', hash: COLORS_HASH, colors};

const TIMEZONES_HASH = 1;
const TIMEZONES: [id: string, name: string, offset: number][] = [
  ['America/Los_Angeles', 'Los Angeles', -8 * HOUR], ['America/New_York', 'New York', -5 * HOUR], ['America/Sao_Paulo', 'São Paulo', -3 * HOUR],
  ['UTC', 'UTC', 0], ['Europe/London', 'London', 0], ['Europe/Berlin', 'Berlin', HOUR], ['Europe/Moscow', 'Moscow', 3 * HOUR],
  ['Asia/Dubai', 'Dubai', 4 * HOUR], ['Asia/Kolkata', 'Kolkata', 5.5 * HOUR], ['Asia/Shanghai', 'Shanghai', 8 * HOUR], ['Asia/Tokyo', 'Tokyo', 9 * HOUR]
];

// * the languages: with no string in a pack the client keeps its own ones from src/lang.ts

const LANGUAGES = [
  {name: 'English', native_name: 'English', lang_code: 'en', plural_code: 'en'},
  {name: 'Russian', native_name: 'Русский', lang_code: 'ru', plural_code: 'ru'},
  {name: 'Arabic', native_name: 'العربية', lang_code: 'ar', plural_code: 'ar', rtl: true}
].map(({rtl, ...language}) => ({
  _: 'langPackLanguage', pFlags: {official: true, ...(rtl && {rtl: true})}, ...language, strings_count: 0, translated_count: 0,
  translations_url: `https://translations.telegram.org/${language.lang_code}/`
}));
const LANG_PACK_VERSION = 1;

const findLanguage = (params: Params) =>
  LANGUAGES.find((language) => language.lang_code === params.lang_code) ?? raise(400, 'LANG_CODE_NOT_SUPPORTED');

const publicMethods: {[name: string]: Method} = {
  'help.getConfig': (context) => {
    const {date} = context.world;
    return {
      _: 'config', pFlags: {default_p2p_contacts: true, revoke_pm_inbox: true}, date, expires: date + HOUR, test_mode: false, this_dc: 2,
      // * addresses reserved for examples: nobody is there, should a client ever dial them
      dc_options: DC_IDS.map((id) => ({_: 'dcOption', pFlags: {static: true}, id, ip_address: `192.0.2.${id}`, port: 443})),
      dc_txt_domain_name: 'apv3.example.com', chat_size_max: 200, megagroup_size_max: 200000, forwarded_count_max: 100, online_update_period_ms: 210000,
      offline_blur_timeout_ms: 5000, offline_idle_timeout_ms: 30000, online_cloud_timeout_ms: 300000, notify_cloud_delay_ms: 30000,
      notify_default_delay_ms: 1500, push_chat_period_ms: 60000, push_chat_limit: 2, edit_time_limit: 2 * DAY, revoke_time_limit: 0x7fffffff,
      revoke_pm_time_limit: 0x7fffffff, rating_e_decay: 2419200, stickers_recent_limit: 200, channels_read_media_period: 7 * DAY,
      call_receive_timeout_ms: 20000, call_ring_timeout_ms: 90000, call_connect_timeout_ms: 30000, call_packet_timeout_ms: 10000,
      me_url_prefix: 'https://t.me/', gif_search_username: 'gif', venue_search_username: 'foursquare', img_search_username: 'bing',
      caption_length_max: 1024, message_length_max: 4096, webfile_dc_id: 4, suggested_lang_code: 'en',
      lang_pack_version: LANG_PACK_VERSION, base_lang_pack_version: LANG_PACK_VERSION,
      reactions_default: settingsOf(context).defaultReaction
    };
  },
  'help.getNearestDc': always({_: 'nearestDc', country: 'US', this_dc: 2, nearest_dc: 2}),
  'help.getAppConfig': (_, params) => params.hash === APP_CONFIG_HASH ?
    {_: 'help.appConfigNotModified'} :
    {_: 'help.appConfig', hash: APP_CONFIG_HASH, config: toJSONValue(APP_CONFIG)},
  // * the client puts the list in place of its own, so it is the whole one
  'help.getCountriesList': (_, params) => params.hash === Countries.hash ?
    {_: 'help.countriesListNotModified'} :
    {
      _: 'help.countriesList', hash: Countries.hash, countries: Countries.countries.map((country) => ({
        ...country, _: 'help.country', pFlags: {}, country_codes: country.country_codes.map((code) => ({...code, _: 'help.countryCode'}))
      }))
    },
  'help.getPeerColors': giveColors([
    ...[0, 1, 2, 3, 4, 5, 6].map((id) => peerColor({color_id: id})),
    ...PEER_COLORS.map(([colors, dark], idx) => peerColor({color_id: idx + 7, colors: colorSet(colors), dark_colors: colorSet(dark)}))
  ]),
  'help.getPeerProfileColors': giveColors(PROFILE_COLORS.map((color, idx) =>
    peerColor({color_id: idx, colors: profileColorSet(color), dark_colors: profileColorSet(color)}))),
  'help.getTimezonesList': (_, params) => params.hash === TIMEZONES_HASH ? {_: 'help.timezonesListNotModified'} : {
    _: 'help.timezonesList', hash: TIMEZONES_HASH, timezones: TIMEZONES.map(([id, name, utc_offset]) => ({_: 'timezone', id, name, utc_offset}))
  },
  // * the promo of the stories draws the first of `users`, and fails with nobody there
  'help.getPremiumPromo': ({world, userId}) => ({
    _: 'help.premiumPromo', status_text: 'By subscribing to Telegram Premium you agree to the Telegram Terms of Service and Privacy Policy.',
    status_entities: [], video_sections: [], videos: [], period_options: [[12, 3599], [1, 499]].map(([months, amount]) => ({
      _: 'premiumSubscriptionOption', pFlags: {}, months, currency: 'USD', amount, bot_url: 'https://t.me/PremiumBot?start=premium'
    })), users: userId ? [world.renderUser(userId, userId)] : []
  }),
  'help.getPromoData': ({world}) => ({_: 'help.promoDataEmpty', expires: world.date + HOUR}),
  'help.getDeepLinkInfo': always({_: 'help.deepLinkInfoEmpty'}),
  'help.dismissSuggestion': always(true),
  'help.saveAppLog': always(true),

  'langpack.getLanguages': always(LANGUAGES),
  'langpack.getLanguage': (_, params) => findLanguage(params),
  'langpack.getLangPack': (_, params) => ({
    _: 'langPackDifference', lang_code: findLanguage(params).lang_code, from_version: 0, version: LANG_PACK_VERSION, strings: []
  }),
  'langpack.getDifference': (_, params) => ({
    _: 'langPackDifference', lang_code: findLanguage(params).lang_code, from_version: params.from_version, version: LANG_PACK_VERSION, strings: []
  }),
  'langpack.getStrings': (_, params) => {
    findLanguage(params);
    return params.keys.map((key: string) => ({_: 'langPackStringDeleted', key}));
  }
};

// * the signed-in part

/** An empty list of something a chat has: the chat itself has to be a readable one */
const emptyOf = <T>(value: T): Method => (context, params) => {
  readablePeer(context, params.peer);
  return value;
};

const accept: Method = emptyOf(true);

const noUpdates: Method = (context, params) => {
  if(params.peer) readablePeer(context, params.peer);
  return answerUpdates(context);
};

const starsBalance = (params: Params) => params.ton ? {_: 'starsTonAmount', amount: 0} : {_: 'starsAmount', amount: 0, nanos: 0};
const giveStars: Method = (context, params) => {
  readablePeer(context, params.peer);
  return {_: 'payments.starsStatus', balance: starsBalance(params), ...NO_PEERS};
};

const STARS_PRICES: [stars: number, cents: number][] = [[100, 199], [250, 499], [500, 999], [1000, 1999], [2500, 4999]];
const giveStarsOptions = (_: string): Method => () =>
  STARS_PRICES.map(([stars, amount]) => ({_, pFlags: {}, stars, currency: 'USD', amount}));

const NO_STORIES = {_: 'stories.stories', count: 0, stories: [] as any[], ...NO_PEERS};

const accountMethods: {[name: string]: Method} = {
  // * looks
  'account.getThemes': always({_: 'account.themes', hash: 0, themes: []}),
  'account.getUniqueGiftChatThemes': always({_: 'account.chatThemes', hash: 0, themes: [], ...NO_PEERS}),
  'account.getWallPapers': always({_: 'account.wallPapers', hash: 0, wallpapers: []}),
  'account.getWallPaper': () => raise(400, 'WALLPAPER_INVALID'),
  'account.getDefaultEmojiStatuses': always({_: 'account.emojiStatuses', hash: 0, statuses: []}),
  'account.getRecentEmojiStatuses': always({_: 'account.emojiStatuses', hash: 0, statuses: []}),
  'messages.getShareThemeBackdrops': always({_: 'shareThemeBackdrops', hash: 0, backdrops: []}),

  // * settings
  'account.registerDevice': always(true),
  'account.unregisterDevice': always(true),
  'account.getContentSettings': (context) => ({
    _: 'account.contentSettings', pFlags: {sensitive_can_change: true, ...(settingsOf(context).sensitive && {sensitive_enabled: true})}
  }),
  'account.setContentSettings': (context, params) => {
    settingsOf(context).sensitive = !!params.sensitive_enabled;
    return true;
  },
  'account.getPrivacy': (context, params) => {
    const key = privacyKeyOf(params);
    const rules: PrivacyRule[] = settingsOf(context).privacy.get(key) ??
      [{_: CONTACTS_ONLY_KEYS.has(key) ? 'privacyValueAllowContacts' : 'privacyValueAllowAll'}];
    return answerPrivacy(context, rules);
  },
  'account.setPrivacy': (context, params) => {
    const key = privacyKeyOf(params);
    const rules = (params.rules as InputPrivacyRule[]).map((rule) => savePrivacyRule(context, rule));
    settingsOf(context).privacy.set(key, rules);
    context.world.tell(context.userId, {_: 'updatePrivacy', key: {_: `privacyKey${key}`} as any, rules});
    return answerPrivacy(context, rules);
  },
  'account.getGlobalPrivacySettings': (context) => settingsOf(context).globalPrivacy,
  'account.setGlobalPrivacySettings': (context, params) => settingsOf(context).globalPrivacy = params.settings,
  'account.getAccountTTL': (context) => ({_: 'accountDaysTTL', days: settingsOf(context).accountTTL}),
  'account.setAccountTTL': (context, params) => {
    if(!(params.ttl.days >= 30 && params.ttl.days <= 730)) raise(400, 'TTL_DAYS_INVALID');
    settingsOf(context).accountTTL = params.ttl.days;
    return true;
  },
  'messages.getDefaultHistoryTTL': (context) => ({_: 'defaultHistoryTTL', period: settingsOf(context).historyTTL}),
  'messages.setDefaultHistoryTTL': (context, params) => {
    settingsOf(context).historyTTL = params.period;
    return true;
  },
  // * the server's flag is the opposite of the name: true is "say nothing"
  'account.getContactSignUpNotification': (context) => settingsOf(context).contactSignUpSilent,
  'account.setContactSignUpNotification': (context, params) => {
    settingsOf(context).contactSignUpSilent = params.silent;
    return true;
  },
  'account.getReactionsNotifySettings': (context) => settingsOf(context).reactionsNotify,
  'account.setReactionsNotifySettings': (context, params) => settingsOf(context).reactionsNotify = params.settings,
  'messages.setDefaultReaction': (context, params) => {
    const {reaction} = params;
    if(reaction?._ === 'reactionEmoji' && !REACTIONS.some(([emoticon]) => emoticon === reaction.emoticon)) raise(400, 'REACTION_INVALID');
    settingsOf(context).defaultReaction = reaction;
    return true;
  },
  'account.getNotifyExceptions': (context) => {
    const {world, userId} = context;
    const changed = [...world.account(userId).dialogs.values()].filter(({notify}) => Object.keys(notify).some((key) => key !== '_' && key !== 'pFlags'));
    return packUpdates(world, userId, changed.map(({peer, notify}) => ({
      _: 'updateNotifySettings', peer: {_: 'notifyPeer', peer: toPeer(peer)}, notify_settings: notify
    })));
  },
  'account.getWebAuthorizations': always({_: 'account.webAuthorizations', authorizations: [], users: []}),
  'account.getPasskeys': always({_: 'account.passkeys', passkeys: []}),
  'account.getConnectedBots': always({_: 'account.connectedBots', connected_bots: [], users: []}),
  'account.getBusinessChatLinks': always({_: 'account.businessChatLinks', links: [], ...NO_PEERS}),
  'account.getPaidMessagesRevenue': always({_: 'account.paidMessagesRevenue', stars_amount: 0}),
  'account.getSavedMusicIds': always({_: 'account.savedMusicIds', ids: []}),

  // * reactions
  'messages.getAvailableReactions': ({server}, params) => params.hash === REACTIONS_HASH ?
    {_: 'messages.availableReactionsNotModified'} :
    {_: 'messages.availableReactions', hash: REACTIONS_HASH, reactions: reactionsOf(server)},
  'messages.getTopReactions': giveReactions,
  'messages.getDefaultTagReactions': giveReactions,
  'messages.getRecentReactions': always({_: 'messages.reactions', hash: 0, reactions: []}),
  'messages.clearRecentReactions': always(true),
  'messages.getSavedReactionTags': always({_: 'messages.savedReactionTags', tags: [], hash: 0}),
  'messages.getAvailableEffects': always({_: 'messages.availableEffects', hash: 0, effects: [], documents: []}),
  'messages.getPaidReactionPrivacy': ({world, userId}) =>
    packUpdates(world, userId, [{_: 'updatePaidReactionPrivacy', private: {_: 'paidReactionPrivacyDefault'}}]),

  // * stickers, emoji and GIFs
  'messages.getStickerSet': (_, params) => ({_: 'messages.stickerSet', set: findSystemSet(params.stickerset), packs: [], keywords: [], documents: []}),
  'messages.getAllStickers': always({_: 'messages.allStickers', hash: 0, sets: []}),
  'messages.getEmojiStickers': always({_: 'messages.allStickers', hash: 0, sets: []}),
  'messages.getStickers': always({_: 'messages.stickers', hash: 0, stickers: []}),
  'messages.getRecentStickers': always({_: 'messages.recentStickers', hash: 0, packs: [], stickers: [], dates: []}),
  'messages.getFavedStickers': always({_: 'messages.favedStickers', hash: 0, packs: [], stickers: []}),
  'messages.getFeaturedStickers': always({_: 'messages.featuredStickers', pFlags: {}, hash: 0, count: 0, sets: [], unread: []}),
  'messages.getOldFeaturedStickers': always({_: 'messages.featuredStickers', pFlags: {}, hash: 0, count: 0, sets: [], unread: []}),
  'messages.readFeaturedStickers': always(true),
  'messages.getArchivedStickers': always({_: 'messages.archivedStickers', count: 0, sets: []}),
  'messages.getAttachedStickers': always([]),
  'messages.searchStickerSets': always({_: 'messages.foundStickerSets', hash: 0, sets: []}),
  'messages.searchStickers': always({_: 'messages.foundStickers', hash: 0, stickers: []}),
  'messages.searchCustomEmoji': always({_: 'emojiList', hash: 0, document_id: []}),
  'messages.getCustomEmojiDocuments': always([]),
  'messages.getEmojiKeywordsDifference': (_, params) => ({
    _: 'emojiKeywordsDifference', lang_code: params.lang_code, from_version: params.from_version, version: 1, keywords: []
  }),
  'messages.getEmojiGroups': always({_: 'messages.emojiGroups', hash: 0, groups: []}),
  'messages.getEmojiStatusGroups': always({_: 'messages.emojiGroups', hash: 0, groups: []}),
  'messages.getEmojiStickerGroups': always({_: 'messages.emojiGroups', hash: 0, groups: []}),
  'messages.getEmojiProfilePhotoGroups': always({_: 'messages.emojiGroups', hash: 0, groups: []}),
  'messages.getSavedGifs': always({_: 'messages.savedGifs', hash: 0, gifs: []}),

  // * a chat being open
  'messages.getPeerSettings': emptyOf({_: 'messages.peerSettings', settings: {_: 'peerSettings', pFlags: {}}, ...NO_PEERS}),
  'messages.hidePeerSettingsBar': accept,
  'messages.getOnlines': (context, params) => {
    const {world} = context;
    const onlines = world.membersOf(readablePeer(context, params.peer)).filter((id) => world.account(id).online).length;
    return {_: 'chatOnlines', onlines};
  },
  'messages.getMessagesViews': (context, params) => {
    const {world, userId} = context;
    const peer = readablePeer(context, params.peer);
    const seen = context.server.feature('views', () => new Set<string>());
    const views = (params.id as number[]).map((id) => {
      const content = world.find(userId, peer, id)?.content;
      if(content?.views === undefined) return {_: 'messageViews'};
      const key = `${userId}/${content.uid}`;
      // the author's own look is the one a post begins with
      if(params.increment && content.fromId !== userId && !seen.has(key)) {
        seen.add(key);
        ++content.views;
      }

      return {_: 'messageViews', views: content.views, forwards: content.extra?.forwards ?? 0};
    });
    return {_: 'messages.messageViews', views, ...NO_PEERS};
  },
  'messages.getExtendedMedia': noUpdates,
  'messages.getSponsoredMessages': emptyOf({_: 'messages.sponsoredMessagesEmpty'}),
  'messages.getWebPagePreview': always({_: 'messages.webPagePreview', media: {_: 'messageMediaEmpty'}, ...NO_PEERS}),
  'messages.getWebPage': (_, params) => ({_: 'messages.webPage', webpage: {_: 'webPageEmpty', id: 0, url: params.url}, ...NO_PEERS}),
  'messages.getFactCheck': (_, params) => params.msg_id.map(() => ({_: 'factCheck', pFlags: {}, hash: 0})),
  'messages.getAttachMenuBots': always({_: 'attachMenuBots', hash: 0, bots: [], users: []}),
  'messages.getAttachMenuBot': () => raise(400, 'BOT_INVALID'),
  'messages.getTranscriptionModels': always([]),
  'messages.reportMessagesDelivery': accept,
  'messages.reportReadMetrics': accept,
  'messages.receivedMessages': always([]),
  'ephemeral.getWelcomeMessages': emptyOf({_: 'ephemeral.welcomeMessages', hash: 0, messages: []}),
  'aicompose.getTones': always({_: 'aicompose.tones', hash: 0, tones: [], users: []}),
  'communities.getJoinedCommunities': always({_: 'messages.chats', chats: []}),
  'feed.getFeed': always({_: 'feed.feedMessages', messages: [], ...NO_PEERS}),
  // the last posts of the public channels the account is not in
  'feed.getForYou': (context, params) => {
    const {world, userId} = context;
    const query = (params.query ?? '').toLowerCase();
    const channels = [...world.channels.values()].filter((channel) =>
      channel.broadcast && channel.username && !channel.members.has(userId) && !world.isKicked(channel, userId));
    const posts = channels.flatMap(({id}) => world.history(userId, `c${id}`))
    .filter(({content}) => !content.action && content.text.toLowerCase().includes(query))
    .sort(newestFirst);
    const items = renderMessages(context, posts.slice(0, params.limit)).map((message) => ({_: 'feedItemMessage', message}));
    return withPeers(context, {_: 'feed.forYouFeed', items});
  },
  'feed.getInterestCategories': always({_: 'feed.interestCategories', categories: [], selected: []}),
  'feed.getSponsoredMessages': always({_: 'messages.sponsoredMessagesEmpty'}),

  // * a profile
  'photos.getUserPhotos': (context, params) => {
    context.world.resolve(context.userId, params.user_id);
    return {_: 'photos.photos', photos: [], users: []};
  },
  'messages.getCommonChats': (context, params) => {
    const {world, userId} = context;
    const otherId = peerNumber(world.resolve(userId, params.user_id));
    const maxId = +params.max_id;
    const all: PeerKey[] = [...[...world.groups.keys()].map((id) => `g${id}` as const), ...[...world.channels.keys()].map((id) => `c${id}` as const)];
    const common = all.filter((peer) => {
      if(maxId && peerNumber(peer) >= maxId) return false;
      if(isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast) return false;
      const members = world.membersOf(peer);
      return members.includes(userId) && members.includes(otherId);
    }).sort((a, b) => peerNumber(b) - peerNumber(a));
    return {_: 'messages.chats', chats: common.slice(0, params.limit || 100).map((peer) => world.renderChat(userId, peer))};
  },
  'bots.getBotInfo': (context, params) => {
    const {world, userId} = context;
    const bot = world.account(params.bot ? peerNumber(world.resolve(userId, params.bot)) : userId);
    if(!bot.bot) raise(400, 'BOT_INVALID');
    return {_: 'bots.botInfo', name: bot.firstName, about: bot.about ?? '', description: ''};
  },
  'bots.canSendMessage': always(false),
  'bots.getPreviewMedias': always([]),
  'bots.getBotRecommendations': always({_: 'users.users', users: []}),
  'bots.getPopularAppBots': always({_: 'bots.popularAppBots', users: []}),
  'bots.getAdminedBots': always([]),

  // * stories
  'stories.getAlbums': emptyOf({_: 'stories.albums', hash: 0, albums: []}),
  'stories.getAlbumStories': emptyOf(NO_STORIES),
  'stories.searchPosts': always({_: 'stories.foundStories', count: 0, stories: [], ...NO_PEERS}),

  // * Stars, Premium, gifts and the wallet
  'payments.getStarsStatus': giveStars,
  'payments.getStarsTransactions': giveStars,
  'payments.getStarsSubscriptions': giveStars,
  'payments.getStarsTopupOptions': giveStarsOptions('starsTopupOption'),
  'payments.getStarsGiftOptions': giveStarsOptions('starsGiftOption'),
  'payments.getStarsGiveawayOptions': always([]),
  'payments.getPremiumGiftCodeOptions': always([[3, 1199], [6, 1599], [12, 2899]].map(([months, amount]) => ({
    _: 'premiumGiftCodeOption', users: 1, months, currency: 'USD', amount
  }))),
  'payments.getStarGifts': always({_: 'payments.starGifts', hash: 0, gifts: [], ...NO_PEERS}),
  'payments.getSavedStarGifts': emptyOf({_: 'payments.savedStarGifts', count: 0, gifts: [], ...NO_PEERS}),
  'payments.getStarGiftCollections': emptyOf({_: 'payments.starGiftCollections', collections: []}),
  'payments.getCurrencyRates': always({_: 'payments.currencyRates', rates: []}),
  'premium.getMyBoosts': always({_: 'premium.myBoosts', my_boosts: [], ...NO_PEERS}),
  'premium.getBoostsList': emptyOf({_: 'premium.boostsList', count: 0, boosts: [], users: []}),
  'premium.getBoostsStatus': (context, params) => {
    const peer = readablePeer(context, params.peer);
    if(!isChannelKey(peer)) return raise(400, 'PEER_ID_INVALID');
    const {username, id} = context.world.channel(peerNumber(peer));
    return {
      _: 'premium.boostsStatus', pFlags: {}, level: 0, current_level_boosts: 0, boosts: 0, next_level_boosts: 1,
      boost_url: username ? `https://t.me/boost/${username}` : `https://t.me/boost?c=${id}`
    };
  },
  'wallet.getState': always({_: 'walletStateEmpty', pFlags: {}})
};

definePublicMethods(publicMethods);
defineMethods(accountMethods);

export const BOOT_PUBLIC_METHODS = Object.keys(publicMethods);
export const BOOT_METHODS = [...BOOT_PUBLIC_METHODS, ...Object.keys(accountMethods)];
