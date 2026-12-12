import {i18n} from '@lib/langPack';
import wrapEmojiTextSpan from '@lib/richTextProcessor/wrapEmojiTextSpan';

export const EMPTY_PLACEHOLDER_CLASS = 'empty-bubble-placeholder';

export function wrapBusinessIntroLines(intro?: {title?: string, description?: string}) {
  // * the user's own words go the way they are written, whatever the interface's direction
  const title = intro?.title ? wrapEmojiTextSpan(intro.title) : i18n('NoMessages');
  const subtitle = intro?.description ? wrapEmojiTextSpan(intro.description) : i18n('NoMessagesGreetingsDescription');
  title.classList.add('center', EMPTY_PLACEHOLDER_CLASS + '-title');
  subtitle.classList.add('center', EMPTY_PLACEHOLDER_CLASS + '-subtitle');
  return {title, subtitle};
}
