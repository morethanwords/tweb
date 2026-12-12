import type {
  ButtonType,
  InlineButtonType,
  KeyboardButtonStyle,
  PageBlock,
  PageButton,
  RichButtonStyle,
  RichText
} from '@layer';

/** Imports nothing: `keyboardButton.ts` pulls in half the popups, and the composer's serializer shares this file. */
export type AnyButtonType = ButtonType | InlineButtonType;
export type RichPageButton = PageButton | RichText.textButton;
export type ButtonBackground = 'success' | 'danger' | 'primary';
export type ButtonRowAlign = 'left' | 'center' | 'right';

export const CHATLESS_BUTTON_TYPES = new Set<AnyButtonType['_']>([
  'inlineButtonTypeUrl',
  'inlineButtonTypeCopy',
  'inlineButtonTypeUserProfile',
  'inlineButtonTypeDisabled'
]);

const BUTTON_TYPE_ICONS: {[type in AnyButtonType['_']]?: Icon} = {
  inlineButtonTypeUrl: 'arrow_next',
  inlineButtonTypeSwitchInline: 'forward_filled',
  inlineButtonTypeBuy: 'card_filled',
  inlineButtonTypeWebView: 'webview',
  buttonTypeSimpleWebView: 'webview',
  inlineButtonTypeGame: 'play_filled',
  inlineButtonTypeCopy: 'copy'
};

export function getButtonTypeIcon(type: AnyButtonType): Icon | undefined {
  return BUTTON_TYPE_ICONS[type._];
}

export function getButtonBackground(style?: KeyboardButtonStyle | RichButtonStyle): ButtonBackground | undefined {
  if(!style) return;
  if(style.pFlags.bg_success) return 'success';
  if(style.pFlags.bg_danger) return 'danger';
  if(style.pFlags.bg_primary) return 'primary';
}

export function getPageButtonRowAlign(block: PageBlock.pageBlockButtonRow): ButtonRowAlign | undefined {
  const {align_left, align_center, align_right} = block.pFlags;
  return align_left ? 'left' : align_center ? 'center' : align_right ? 'right' : undefined;
}
