import type {InputSavedStarGift, Reaction, ShareTheme, ShareThemeBackdropOption, StarGift, StarGiftAttribute} from '@layer';
import {BackdropInput, DEFAULT_BACKDROP, DEFAULT_BACKDROP_NAME} from '@components/popups/myQrCode/colors';
import {BUILT_IN_BACKDROPS, isBuiltInBackdropId} from '@components/popups/myQrCode/backdropTable';
import getUniqueGiftAttributes from '@appManagers/utils/gifts/getUniqueGiftAttributes';

export const MAX_THEME_EMOJI = 6;

export type ThemeKind = 'default' | 'color' | 'emoji' | 'gift';

export type ThemeEmoji = {
  emoticon?: string,
  documentId?: DocId
};

export type GiftArt = {
  model?: StarGiftAttribute.starGiftAttributeModel['document'],
  pattern?: StarGiftAttribute.starGiftAttributePattern['document']
};

export type Appearance = {
  kind: ThemeKind,
  backdrop: BackdropInput,
  backdropId?: number,
  emojis: ThemeEmoji[],
  gift?: StarGift.starGiftUnique,
  giftArt?: GiftArt
};

export function reactionToThemeEmoji(reaction: Reaction): ThemeEmoji | undefined {
  if(reaction._ === 'reactionEmoji') return {emoticon: reaction.emoticon};
  if(reaction._ === 'reactionCustomEmoji') return {documentId: reaction.document_id as DocId};
}

export const themeEmojiKey = (emoji: ThemeEmoji) => emoji.documentId ? 'c:' + emoji.documentId : emoji.emoticon;

export function getDefaultBackdrop(backdrops?: ShareThemeBackdropOption[]): BackdropInput {
  return backdrops?.find((backdrop) => backdrop.name === DEFAULT_BACKDROP_NAME) || {...DEFAULT_BACKDROP, name: DEFAULT_BACKDROP_NAME};
}

function defaultAppearance(backdrops?: ShareThemeBackdropOption[]): Appearance {
  const backdrop = getDefaultBackdrop(backdrops);
  return {
    kind: 'default',
    backdrop,
    backdropId: (backdrop as ShareThemeBackdropOption).backdrop_id,
    emojis: []
  };
}

export function shareThemeToAppearance(theme: ShareTheme | undefined, backdrops?: ShareThemeBackdropOption[]): Appearance {
  switch(theme?._) {
    case 'shareThemeEmojiBackdrop': {
      const emojis = (theme.emojis || []).map(reactionToThemeEmoji).filter(Boolean).slice(0, MAX_THEME_EMOJI);
      const id = theme.backdrop_id;
      const backdrop = id === undefined ? undefined :
        backdrops?.find((option) => option.backdrop_id === id) ??
        (isBuiltInBackdropId(id) ? BUILT_IN_BACKDROPS.find((option) => option.backdrop_id === id) : undefined);
      const isDefault = !backdrop || backdrop.name === DEFAULT_BACKDROP_NAME;
      if(isDefault) {
        return {...defaultAppearance(backdrops), kind: emojis.length ? 'emoji' : 'default', emojis};
      }

      return {kind: emojis.length ? 'emoji' : 'color', backdrop, backdropId: backdrop.backdrop_id, emojis};
    }

    case 'shareThemeGift': {
      const gift = theme.stargift;
      if(gift._ !== 'starGiftUnique') break;

      const {backdrop, model, pattern} = getUniqueGiftAttributes(gift);
      if(!backdrop) break;

      return {
        kind: 'gift',
        backdrop: {
          center_color: backdrop.center_color,
          edge_color: backdrop.edge_color,
          pattern_color: backdrop.pattern_color,
          text_color: backdrop.text_color
        },
        emojis: [],
        gift,
        giftArt: {model: model?.document, pattern: pattern?.document}
      };
    }
  }

  return defaultAppearance(backdrops);
}

export const isDefaultBackdrop = (backdrop: BackdropInput) => backdrop.name === DEFAULT_BACKDROP_NAME;

export const waitsForServedId = (appearance: Appearance) => {
  return appearance.kind !== 'gift' && !isDefaultBackdrop(appearance.backdrop) && isBuiltInBackdropId(appearance.backdropId);
};

export function withBackdrop(appearance: Appearance, backdrops: ShareThemeBackdropOption[] | undefined, option?: ShareThemeBackdropOption): Appearance {
  const backdrop = option && !isDefaultBackdrop(option) ? option : getDefaultBackdrop(backdrops);
  const isDefault = isDefaultBackdrop(backdrop);
  const emojis = appearance.kind === 'gift' ? [] : appearance.emojis;
  return {
    kind: emojis.length ? 'emoji' : isDefault ? 'default' : 'color',
    backdrop,
    backdropId: (backdrop as ShareThemeBackdropOption).backdrop_id,
    emojis
  };
}

export function withEmojiToggled(appearance: Appearance, emoji: ThemeEmoji, fallback: Appearance): Appearance {
  const base = appearance.kind === 'gift' ? fallback : appearance;
  const key = themeEmojiKey(emoji);
  const without = base.emojis.filter((item) => themeEmojiKey(item) !== key);
  const emojis = without.length < base.emojis.length ? without : [...base.emojis, emoji].slice(-MAX_THEME_EMOJI);
  return {
    kind: emojis.length ? 'emoji' : isDefaultBackdrop(base.backdrop) ? 'default' : 'color',
    backdrop: base.backdrop,
    backdropId: base.backdropId,
    emojis
  };
}

export function withGift(gift: StarGift.starGiftUnique): Appearance | undefined {
  return shareThemeToAppearance({_: 'shareThemeGift', stargift: gift});
}

export type ShareThemeToSave = {
  theme: ShareTheme,
  shown: ShareTheme
};

export function appearanceToShareTheme(appearance: Appearance, giftInput?: InputSavedStarGift): ShareThemeToSave | undefined {
  if(appearance.kind === 'gift') {
    if(!appearance.gift || !giftInput) return;
    return {
      theme: {_: 'inputShareThemeGift', stargift: giftInput},
      shown: {_: 'shareThemeGift', stargift: appearance.gift}
    };
  }

  const hasBackdrop = !isDefaultBackdrop(appearance.backdrop) && appearance.backdropId !== undefined;
  if(!hasBackdrop && !appearance.emojis.length) {
    return {theme: {_: 'shareThemeDefault'}, shown: {_: 'shareThemeDefault'}};
  }

  const theme: ShareTheme.shareThemeEmojiBackdrop = {_: 'shareThemeEmojiBackdrop'};
  if(hasBackdrop) theme.backdrop_id = appearance.backdropId;
  if(appearance.emojis.length) {
    theme.emojis = appearance.emojis.map((emoji): Reaction => emoji.documentId ?
      {_: 'reactionCustomEmoji', document_id: emoji.documentId} :
      {_: 'reactionEmoji', emoticon: emoji.emoticon});
  }

  return {theme, shown: theme};
}

export function giftToInput(gift: StarGift.starGiftUnique, isSelf: boolean, chatInput?: InputSavedStarGift): InputSavedStarGift | undefined {
  if(isSelf) return gift.slug ? {_: 'inputSavedStarGiftSlug', slug: gift.slug} : undefined;
  return chatInput?._ === 'inputSavedStarGiftChat' ? chatInput : undefined;
}
