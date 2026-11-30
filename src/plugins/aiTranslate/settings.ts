import {createPluginSettings} from '@/plugins/sdk/settings';
import {appSettings} from '@stores/appSettings';

export const AI_TRANSLATE_ID = 'aiTranslate';

export type AiTranslateSettings = {
  provider: 'openrouter',
  apiKey: string,
  model: string,
  /** Empty means DEFAULT_TRANSLATE_PROMPT. */
  prompt: string,
  /** ISO code of the language outgoing messages are translated into. */
  targetLanguage: string,
  autoSend: boolean,
  contextCount: number,
  enterTranslates: boolean
};

export const AI_TRANSLATE_DEFAULTS: AiTranslateSettings = {
  provider: 'openrouter',
  apiKey: '',
  model: 'qwen/qwen3.7-flash',
  prompt: '',
  targetLanguage: 'es',
  autoSend: true,
  contextCount: 10,
  enterTranslates: false
};

export const aiTranslateSettings = createPluginSettings(AI_TRANSLATE_ID, AI_TRANSLATE_DEFAULTS);

/**
 * Before the plugin SDK these settings lived at `settings.aiTranslate`, a
 * field patched into core's StateSettings. Carry them over once.
 */
export function migrateLegacySettings() {
  const legacy = (appSettings as unknown as {aiTranslate?: Partial<AiTranslateSettings>}).aiTranslate;
  if(!legacy || !aiTranslateSettings.isEmpty()) return;

  const picked: Partial<AiTranslateSettings> = {};
  for(const key of Object.keys(AI_TRANSLATE_DEFAULTS) as (keyof AiTranslateSettings)[]) {
    if(legacy[key] !== undefined) (picked as any)[key] = legacy[key];
  }

  return aiTranslateSettings.assign(picked);
}
