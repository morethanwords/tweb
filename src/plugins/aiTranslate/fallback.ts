import type {TextWithEntities} from '@layer';
import {aiTranslateSettings} from '@/plugins/aiTranslate/settings';
import {translateText} from '@/plugins/aiTranslate/translateService';
import {getLanguageName} from '@/plugins/aiTranslate/languageNames';
import detectLanguage from '@lib/tinyld/detect';

export type FallbackDeps = {
  /** Whether the AI translator is configured. */
  canTranslate: () => boolean,
  translate: (text: string, lang: string) => Promise<string>,
  detectLanguage: (text: string) => MaybePromise<string>
};

const defaultDeps: FallbackDeps = {
  canTranslate: () => !!aiTranslateSettings.get('apiKey'),
  translate: (text, lang) => translateText({
    text,
    targetLanguage: getLanguageName(lang),
    context: [],
    settings: {...aiTranslateSettings.values}
  }),
  detectLanguage
};

const baseLanguage = (lang: string) => lang?.toLowerCase().split('-')[0];

/**
 * Telegram's translator first; the user's own AI translator when Telegram
 * fails, or hands the text back untouched while it is not already in `lang`.
 * The AI result carries no entities — formatting is lost on that path.
 */
export function createAiTranslateFallback(deps: FallbackDeps = defaultDeps) {
  // One request per text+language for the lifetime of the tab, so re-renders,
  // scrolling and the reply preview of the same message don't pay again.
  const cache = new Map<string, Promise<TextWithEntities>>();

  const translateWithAi = (text: string, lang: string) => {
    const key = lang + '\n' + text;
    let promise = cache.get(key);
    if(!promise) {
      promise = deps.translate(text, lang).then((translated): TextWithEntities => ({
        _: 'textWithEntities',
        text: translated,
        entities: []
      }));
      promise.catch(() => cache.delete(key));
      cache.set(key, promise);
    }

    return promise;
  };

  return async function withAiTranslateFallback(
    telegram: MaybePromise<TextWithEntities>,
    originalText: string,
    lang: string
  ): Promise<TextWithEntities> {
    const canFallback = deps.canTranslate() && !!originalText?.trim() && !!lang;

    let result: TextWithEntities, error: any;
    try {
      result = await telegram;
    } catch(err) {
      error = err;
    }

    if(!canFallback) {
      if(error) throw error;
      return result;
    }

    const unchanged = !result || result.text.trim() === originalText.trim();
    if(!error && !unchanged) {
      return result;
    }

    if(!error && baseLanguage(await deps.detectLanguage(originalText)) === baseLanguage(lang)) {
      return result;
    }

    try {
      return await translateWithAi(originalText, lang);
    } catch(aiError) {
      console.warn('[aiTranslate] fallback failed', aiError);
      if(error) throw error;
      return result;
    }
  };
}
