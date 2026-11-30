/*
 * AI translate — translate what you type with your own OpenRouter model, and
 * fall back to it when Telegram's translator fails on a message.
 */

import ChatInput from '@components/chat/input';
import {definePlugin} from '@/plugins/sdk/plugin';
import {createAiTranslateFallback} from '@/plugins/aiTranslate/fallback';
import {attachToChatInput} from '@/plugins/aiTranslate/chatInput';
import {AI_TRANSLATE_ID, migrateLegacySettings} from '@/plugins/aiTranslate/settings';
import AiTranslateSettingsEntry from '@/plugins/aiTranslate/settingsEntry';
import '@/plugins/aiTranslate/aiTranslate.scss';

export default definePlugin({
  id: AI_TRANSLATE_ID,
  name: 'AI Translate',
  setup(ctx) {
    migrateLegacySettings();

    // translate our own messages too, not only incoming ones
    ctx.addFilter('translation.includeOutgoing', () => true);

    const withFallback = createAiTranslateFallback();
    ctx.addFilter('translation.result', (value, {kind, text, lang, onlyCache}) => {
      // rich messages and summaries keep Telegram's result; a cache-only probe
      // that missed must stay a miss so the caller asks for real
      if(kind !== 'text' || (onlyCache && !value)) return value;
      return withFallback(value as MaybePromise<any>, text, lang);
    });

    ctx.registerSlot('settings.sections', AiTranslateSettingsEntry);

    attachToChatInput(ctx, ChatInput.prototype);
  }
});
