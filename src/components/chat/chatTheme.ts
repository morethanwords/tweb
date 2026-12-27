import {unwrap} from 'solid-js/store';
import {ChatFull, ChatTheme, StarGift, Theme, UserFull, WallPaper, WallPaperSettings} from '@layer';
import {appState} from '@stores/appState';
import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import {hotListen} from '@helpers/hotModule';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import {cleanEmoji} from '@lib/richTextProcessor/fixEmoji';
import rootScope from '@lib/rootScope';

export type GiftTheme = Theme.theme & {giftTheme: ChatTheme.chatThemeUniqueGift};

// * the background tells themes apart by reference — one object per gift keeps it from redrawing
const giftThemes: Map<string, GiftTheme> = new Map();

// * the peers' own: another account's, or a locked client's, they are not to be kept
hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  giftThemes.clear();
  wallPaperSnapshots.clear();
});

export function getGiftChatThemeSlug(chatTheme: ChatTheme | undefined) {
  return chatTheme?._ === 'chatThemeUniqueGift' ? (chatTheme.gift as StarGift.starGiftUnique).slug : undefined;
}

/**
 * What tells chat themes apart: an emoticon, a gift, or '' for no theme. An emoticon is compared
 * without its variation selectors, as tdesktop finds it: the server names the theme it was given
 * as `⛄` by `⛄️` in the service message.
 */
export function getChatThemeKey(chatTheme: ChatTheme | undefined) {
  const slug = getGiftChatThemeSlug(chatTheme);
  if(slug) {
    return 'gift:' + slug;
  }

  const emoticon = (chatTheme as ChatTheme.chatTheme)?.emoticon;
  return emoticon ? cleanEmoji(emoticon) : '';
}

export function getThemeByEmoticon(emoticon: string | undefined) {
  if(!emoticon) {
    return;
  }

  const key = cleanEmoji(emoticon);
  return unwrap(appState.accountThemes.themes?.find((theme) => theme.emoticon && cleanEmoji(theme.emoticon) === key));
}

export function getThemeFromChatTheme(chatTheme: ChatTheme | undefined): Theme | undefined {
  const slug = getGiftChatThemeSlug(chatTheme);
  if(!slug) {
    return getThemeByEmoticon((chatTheme as ChatTheme.chatTheme)?.emoticon);
  }

  let theme = giftThemes.get(slug);
  if(!theme) {
    if(!(chatTheme as ChatTheme.chatThemeUniqueGift).theme_settings?.length) {
      return;
    }

    // * a copy: the full peer store reconciles its theme in place once the chat takes another one
    const giftTheme = copy(unwrap(chatTheme as ChatTheme.chatThemeUniqueGift));
    theme = {
      _: 'theme',
      id: 'gift:' + slug,
      access_hash: '',
      slug: '',
      title: getCollectibleName(giftTheme.gift as StarGift.starGiftUnique),
      pFlags: {},
      settings: giftTheme.theme_settings,
      giftTheme
    };
    giftThemes.set(slug, theme);
  }

  return theme;
}

export function getGiftChatTheme(theme: unknown) {
  return (theme as GiftTheme)?.giftTheme;
}

// * one copy per wallpaper as it is set up: the background tells them apart by reference, and the
// * full peer store rewrites its own object in place when the same wallpaper comes with new settings
const wallPaperSnapshots: Map<string, WallPaper> = new Map();

/**
 * The chat's wallpaper as the background takes it. An image dimmed by its intensity is drawn
 * differently by day and by night, so with `isNight` it is a new one for each side of the day.
 */
function getWallPaperSnapshot(wallPaper: WallPaper, isNight?: boolean) {
  const settings = JSON.stringify(wallPaper.settings ?? null);
  const isDimmedImage = wallPaper._ === 'wallPaper' && !wallPaper.pFlags?.pattern && !!wallPaper.settings?.intensity;
  const key = wallPaper.id + settings + (isDimmedImage && isNight !== undefined ? (isNight ? ':night' : ':day') : '');
  let snapshot = wallPaperSnapshots.get(key);
  if(!snapshot) {
    wallPaperSnapshots.set(key, snapshot = copy(unwrap(wallPaper)));
  }

  return snapshot;
}

const NO_SETTINGS: WallPaperSettings = {_: 'wallPaperSettings', pFlags: {}};

export function isSameWallPaper(a: WallPaper, b: WallPaper) {
  return a._ === b._ &&
    String(a.id) === String(b.id) &&
    deepEqual(a.settings ?? NO_SETTINGS, b.settings ?? NO_SETTINGS, ['flags']);
}

export function getChatBackgroundFromFullPeer(
  fullPeer: UserFull | ChatFull | undefined,
  isNight?: boolean
): {theme?: Theme, wallPaper?: WallPaper} {
  if(!fullPeer) {
    return {};
  }

  const storeWallPaper = (fullPeer as ChatFull.channelFull).wallpaper;
  const wallPaper = storeWallPaper && getWallPaperSnapshot(storeWallPaper, isNight);
  const theme = getThemeFromChatTheme((fullPeer as UserFull.userFull).theme) ||
    getThemeByEmoticon((fullPeer as ChatFull.channelFull).theme_emoticon);
  const wallPaperTheme = getThemeByEmoticon(wallPaper?.settings?.emoticon);
  if(wallPaperTheme) {
    return {theme: theme || wallPaperTheme};
  }

  return {theme, wallPaper};
}
