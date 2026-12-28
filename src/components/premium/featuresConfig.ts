import {FormatterArguments, i18n, LangPackKey} from '@lib/langPack';
import {Document} from '@layer';
import {ApiLimitType} from '@appManagers/apiManagerMethods';
import {AppManagers} from '@lib/managers';
import formatBytes from '@helpers/formatBytes';

// A function where an argument is a node: a node stands in one place, and a feature is named in its row of the
// list, on its slide and by its dot at once.
type FeatureArguments = FormatterArguments | (() => FormatterArguments);

export interface PremiumPromoFeature {
  feature: PremiumPromoFeatureType;
  icon: Icon;
  titleLangKey: LangPackKey;
  subtitleLangKey: LangPackKey;
  actionTitleLangKey?: LangPackKey;
  actionIcon?: Icon;
  headerLangKey?: LangPackKey;
  titleLangArgs?: FeatureArguments;
  subtitleLangArgs?: FeatureArguments;
  _titleLangArgs?: (managers: AppManagers) => MaybePromise<FeatureArguments>;
  _subtitleLangArgs?: (managers: AppManagers) => MaybePromise<FeatureArguments>;
  videoPosition?: 'bottom' | 'top';
  video?: Document.document;
  type?: string;
  content?: Array<{
    titleLangKey?: LangPackKey,
    titleLangArgs?: FormatterArguments,
    _titleLangArgs?: (managers: AppManagers) => MaybePromise<FormatterArguments>;
    subtitleLangKey?: LangPackKey,
    subtitleLangArgs?: FormatterArguments,
    _subtitleLangArgs?: (managers: AppManagers) => MaybePromise<FormatterArguments>,
    iconColor?: string,
    icon?: Icon,
    backgroundColor?: string,
    limitType?: ApiLimitType,
    name?: string,
    free?: number,
    premium?: number
  }>;
  new?: boolean
}

const getArguments = (args?: FeatureArguments) => typeof(args) === 'function' ? args() : args;

export const featureTitle = (feature: PremiumPromoFeature) =>
  i18n(feature.titleLangKey, getArguments(feature.titleLangArgs));

export const featureSubtitle = (feature: PremiumPromoFeature) =>
  i18n(feature.subtitleLangKey, getArguments(feature.subtitleLangArgs));

export const PREMIUM_FEATURES_COLORS: string[] = [
  '#ef6922',
  '#e95a2c',
  '#e74e33',
  '#e3433c',
  '#db374b',
  '#cb3e6d',
  '#bc4395',
  '#ab4ac4',
  '#9b4fed',
  '#8958ff',
  '#676bff',
  '#5b79ff',
  '#4492ff',
  '#429bd5',
  '#41a6a5',
  '#3eb26d',
  '#3dbd4a'
];

const stories: PremiumPromoFeature = {
  feature: 'stories',
  icon: 'stories',
  titleLangKey: 'Premium.Boarding.Stories.Title',
  subtitleLangKey: 'Premium.Boarding.Stories.Info',
  type: 'upgraded-stories',
  content: [{
    titleLangKey: 'PremiumStoriesPriority',
    subtitleLangKey: 'PremiumStoriesPriorityDescription',
    iconColor: '#0079FE',
    icon: 'multistories'
  }, {
    titleLangKey: 'PremiumStoriesStealth',
    subtitleLangKey: 'PremiumStoriesStealthDescription',
    iconColor: '#7889FE',
    icon: 'eyecross'
  }, {
    titleLangKey: 'PremiumStoriesViews',
    subtitleLangKey: 'PremiumStoriesViewsDescription',
    iconColor: '#A45FE6',
    icon: 'eye'
  }, {
    titleLangKey: 'PremiumStoriesExpiration',
    subtitleLangKey: 'PremiumStoriesExpirationDescription',
    iconColor: '#C355AE',
    icon: 'timer_filled'
  }, {
    titleLangKey: 'PremiumStoriesSaveToGallery',
    subtitleLangKey: 'PremiumStoriesSaveToGalleryDescription',
    iconColor: '#E85D43',
    icon: 'arrowcircle'
  }, {
    titleLangKey: 'PremiumStoriesCaption',
    subtitleLangKey: 'PremiumStoriesCaptionDescription',
    iconColor: '#F1822A',
    icon: 'list'
  }, {
    titleLangKey: 'PremiumStoriesFormatting',
    subtitleLangKey: 'PremiumStoriesFormattingDescription',
    iconColor: '#E6AC19',
    icon: 'limit_link'
  }]
};

const wrapGetLimitArgument = (limitType: ApiLimitType) => (managers: AppManagers) => managers.apiManager.getLimit(limitType, true).then((limit) => [limit]);

const doubleLimits: PremiumPromoFeature = {
  feature: 'double_limits',
  icon: 'premium_limits_filled',
  titleLangKey: 'Premium.Boarding.Double.Title',
  subtitleLangKey: 'Premium.Boarding.Double.Info',
  headerLangKey: 'Premium.Boarding.Double.Title',
  _subtitleLangArgs: (managers) => Promise.all(
    (['channels', 'folders', 'pin', 'links'] as ApiLimitType[]).map((type) => {
      return managers.apiManager.getLimit(type, true);
    })
  ),
  type: 'limits',
  content: [{
    titleLangKey: 'GroupsAndChannelsLimitTitle',
    subtitleLangKey: 'GroupsAndChannelsLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('channels'),
    limitType: 'channels',
    backgroundColor: '#5B9FFF'
  }, {
    titleLangKey: 'PinChatsLimitTitle',
    subtitleLangKey: 'PinChatsLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('pin'),
    limitType: 'pin',
    backgroundColor: '#7889FE'
  }, {
    titleLangKey: 'PublicLinksLimitTitle',
    subtitleLangKey: 'PublicLinksLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('links'),
    limitType: 'links',
    backgroundColor: '#9376FF'
  }, {
    titleLangKey: 'SavedGifsLimitTitle',
    subtitleLangKey: 'SavedGifsLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('gifs'),
    limitType: 'gifs',
    backgroundColor: '#AB63F2'
  }, {
    titleLangKey: 'FavoriteStickersLimitTitle',
    subtitleLangKey: 'FavoriteStickersLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('favedStickers'),
    limitType: 'favedStickers',
    backgroundColor: '#C456AE'
  }, {
    titleLangKey: 'BioLimitTitle',
    subtitleLangKey: 'BioLimitSubtitle',
    limitType: 'bio',
    backgroundColor: '#CE569A'
  }, {
    titleLangKey: 'CaptionsLimitTitle',
    subtitleLangKey: 'CaptionsLimitSubtitle',
    limitType: 'caption',
    backgroundColor: '#DA5786'
  }, {
    titleLangKey: 'FoldersLimitTitle',
    subtitleLangKey: 'FoldersLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('folders'),
    limitType: 'folders',
    backgroundColor: '#DB496F'
  }, {
    titleLangKey: 'ChatPerFolderLimitTitle',
    subtitleLangKey: 'ChatPerFolderLimitSubtitle',
    _subtitleLangArgs: wrapGetLimitArgument('folderPeers'),
    limitType: 'folderPeers',
    backgroundColor: '#E85D43'
  }, {
    titleLangKey: 'ConnectedAccountsLimitTitle',
    subtitleLangKey: 'ConnectedAccountsLimitSubtitle',
    subtitleLangArgs: [4],
    free: 3,
    premium: 4,
    backgroundColor: '#F1822A'
  }]
};

const formatParts = (parts: number) => formatBytes(parts * 1.024 * 512 * 1024, 0);

// the server lists it among the business features, yet it is also reached by name from the
// premium promo (`showPremiumPopup`), so both sets carry it
const folderTags: PremiumPromoFeature = {
  feature: 'folder_tags',
  icon: 'premium_tags_filled',
  titleLangKey: 'PremiumPreviewFolderTags',
  subtitleLangKey: 'PremiumPreviewFolderTagsDescription',
  videoPosition: 'top'
};

export const BUSINESS_FEATURES: {[type in PremiumPromoFeatureType]?: PremiumPromoFeature} = {
  greeting_message: {
    feature: 'greeting_message',
    icon: 'message_add',
    titleLangKey: 'PremiumBusinessGreetingMessages',
    subtitleLangKey: 'PremiumBusinessGreetingMessagesDescription',
    videoPosition: 'top'
  },
  away_message: {
    feature: 'away_message',
    icon: 'message_away',
    titleLangKey: 'PremiumBusinessAwayMessages',
    subtitleLangKey: 'PremiumBusinessAwayMessagesDescription',
    videoPosition: 'top'
  },
  quick_replies: {
    feature: 'quick_replies',
    icon: 'message_filled',
    titleLangKey: 'PremiumBusinessQuickReplies',
    subtitleLangKey: 'PremiumBusinessQuickRepliesDescription',
    videoPosition: 'top'
  },
  business_hours: {
    feature: 'business_hours',
    icon: 'time_filled',
    titleLangKey: 'PremiumBusinessOpeningHours',
    subtitleLangKey: 'PremiumBusinessOpeningHoursDescription',
    videoPosition: 'top'
  },
  business_location: {
    feature: 'business_location',
    icon: 'location_filled',
    titleLangKey: 'PremiumBusinessLocation',
    subtitleLangKey: 'PremiumBusinessLocationDescription',
    videoPosition: 'top'
  },
  business_links: {
    feature: 'business_links',
    icon: 'link_filled',
    titleLangKey: 'PremiumBusinessChatLinks',
    subtitleLangKey: 'PremiumBusinessChatLinksDescription',
    videoPosition: 'top'
  },
  business_intro: {
    feature: 'business_intro',
    icon: 'message_quote',
    titleLangKey: 'PremiumBusinessIntro',
    subtitleLangKey: 'PremiumBusinessIntroDescription',
    videoPosition: 'top'
  },
  business_bots: {
    feature: 'business_bots',
    icon: 'bot_filled',
    titleLangKey: 'PremiumBusinessChatbots',
    subtitleLangKey: 'PremiumBusinessChatbotsDescription',
    videoPosition: 'top'
  },
  folder_tags: folderTags
};

export const BUSINESS_FEATURES_FALLBACK_ORDER: PremiumPromoFeatureType[] = [
  'greeting_message',
  'away_message',
  'quick_replies',
  'business_hours',
  'business_location',
  'business_links',
  'business_intro',
  'business_bots',
  'folder_tags'
];

export const PREMIUM_FEATURES: {[type in PremiumPromoFeatureType]?: PremiumPromoFeature} = {
  stories: stories,
  double_limits: doubleLimits,
  voice_to_text: {
    feature: 'voice_to_text',
    icon: 'premium_transcription_filled',
    titleLangKey: 'Premium.Boarding.Voice.Title',
    subtitleLangKey: 'Premium.Boarding.Voice.Info',
    videoPosition: 'top'
  },
  faster_download: {
    feature: 'faster_download',
    icon: 'premium_speed_filled',
    titleLangKey: 'Premium.Boarding.Download.Title',
    subtitleLangKey: 'Premium.Boarding.Download.Info',
    videoPosition: 'top'
  },
  translations: {
    feature: 'translations',
    icon: 'premium_translate',
    titleLangKey: 'Premium.Boarding.Translate.Title',
    subtitleLangKey: 'Premium.Boarding.Translate.Info',
    videoPosition: 'top'
  },
  animated_emoji: {
    feature: 'animated_emoji',
    icon: 'premium_emoji_filled',
    titleLangKey: 'Premium.Boarding.Emoji.Title',
    subtitleLangKey: 'Premium.Boarding.Emoji.Info'
  },
  more_upload: {
    feature: 'more_upload',
    icon: 'premium_filesize_filled',
    titleLangKey: 'Premium.Boarding.FileSize.Title',
    _titleLangArgs: (managers) => managers.apiManager.getLimit('uploadFileParts', true).then((parts) => () => [formatParts(parts)]),
    subtitleLangKey: 'Premium.Boarding.FileSize.Info',
    _subtitleLangArgs: (managers) => Promise.all(
      [false, true].map((isPremium) => managers.apiManager.getLimit('uploadFileParts', isPremium))
    ).then((limits) => () => limits.map(formatParts))
  },
  emoji_status: {
    feature: 'emoji_status',
    icon: 'premium_status_filled',
    titleLangKey: 'Premium.Boarding.Status.Title',
    subtitleLangKey: 'Premium.Boarding.Status.Info',
    videoPosition: 'top'
  },
  peer_colors: {
    feature: 'peer_colors',
    icon: 'premium_colors_filled',
    titleLangKey: 'Premium.Promo.Colors.Title',
    subtitleLangKey: 'Premium.Promo.Colors.Subtitle',
    videoPosition: 'top'
  },
  wallpapers: {
    feature: 'wallpapers',
    icon: 'premium_wallpaper_filled',
    titleLangKey: 'Premium.Promo.Wallpaper.Title',
    subtitleLangKey: 'Premium.Promo.Wallpaper.Subtitle',
    videoPosition: 'top'
  },
  profile_badge: {
    feature: 'profile_badge',
    icon: 'star',
    titleLangKey: 'Premium.Boarding.Badge.Title',
    subtitleLangKey: 'Premium.Boarding.Badge.Info',
    videoPosition: 'top'
  },
  advanced_chat_management: {
    feature: 'advanced_chat_management',
    icon: 'premium_management_filled',
    titleLangKey: 'Premium.Boarding.Chats.Title',
    subtitleLangKey: 'Premium.Boarding.Chats.Info',
    videoPosition: 'top'
  },
  no_ads: {
    feature: 'no_ads',
    icon: 'premium_noads_filled',
    titleLangKey: 'Premium.Boarding.NoAds.Title',
    subtitleLangKey: 'Premium.Boarding.NoAds.Info'
  },
  infinite_reactions: {
    feature: 'infinite_reactions',
    icon: 'premium_reactions_filled',
    titleLangKey: 'Premium.Boarding.ReactionsNew.Title',
    subtitleLangKey: 'Premium.Boarding.ReactionsNew.Info',
    videoPosition: 'top'
  },
  animated_userpics: {
    feature: 'animated_userpics',
    icon: 'premium_avatars_filled',
    titleLangKey: 'Premium.Boarding.Avatar.Title',
    subtitleLangKey: 'Premium.Boarding.Avatar.Info',
    videoPosition: 'top'
  },
  premium_stickers: {
    feature: 'premium_stickers',
    icon: 'premium_stickers_filled',
    titleLangKey: 'Premium.Boarding.Stickers.Title',
    subtitleLangKey: 'Premium.Boarding.Stickers.Info',
    type: 'premium-stickers'
  },
  last_seen: {
    feature: 'last_seen',
    icon: 'premium_lastseen_filled',
    titleLangKey: 'PremiumPreviewLastSeen',
    subtitleLangKey: 'PremiumPreviewLastSeenDescription',
    videoPosition: 'top'
  },
  message_privacy: {
    feature: 'message_privacy',
    icon: 'premium_privacy_filled',
    titleLangKey: 'PremiumPreviewMessagePrivacy',
    subtitleLangKey: 'PremiumPreviewMessagePrivacyDescription',
    videoPosition: 'top'
  },
  saved_tags: {
    feature: 'saved_tags',
    icon: 'premium_tags_filled',
    titleLangKey: 'PremiumPreviewTags',
    subtitleLangKey: 'PremiumPreviewTagsDescription2',
    videoPosition: 'top'
  },
  folder_tags: folderTags,
  pm_noforwards: {
    feature: 'pm_noforwards',
    icon: 'sharingoff_filled',
    titleLangKey: 'Premium.Boarding.NoForwards.Title',
    subtitleLangKey: 'Premium.Boarding.NoForwards.Info',
    videoPosition: 'top'
  },
  effects: {
    feature: 'effects',
    icon: 'premium_effects_filled',
    titleLangKey: 'PremiumPreviewEffects',
    subtitleLangKey: 'PremiumPreviewEffectsDescription',
    videoPosition: 'top'
  },
  ai_compose: {
    feature: 'ai_compose',
    icon: 'ai_filled',
    titleLangKey: 'PremiumPreviewAIEditor',
    subtitleLangKey: 'PremiumPreviewAIEditorDescription',
    videoPosition: 'top',
    new: true
  },
  rich_formatting: {
    feature: 'rich_formatting',
    icon: 'premium_formatting_filled',
    titleLangKey: 'PremiumPreviewRichEditor',
    subtitleLangKey: 'PremiumPreviewRichEditorDescription',
    videoPosition: 'top',
    new: true
  },
  todo: {
    feature: 'todo',
    icon: 'checklist_done',
    titleLangKey: 'PremiumPreviewTodo',
    subtitleLangKey: 'PremiumPreviewTodoDescription',
    videoPosition: 'top'
  }
};
