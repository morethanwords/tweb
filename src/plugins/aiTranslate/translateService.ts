import type {AiTranslateSettings} from '@/plugins/aiTranslate/settings';
import {DEFAULT_TRANSLATE_PROMPT} from '@/plugins/aiTranslate/prompt';

export const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

export type ContextMessage = {sender: string, text: string};

export function buildTranslatePrompt(options: {
  text: string,
  targetLanguage: string,
  context: ContextMessage[],
  prompt?: string
}) {
  const {text, targetLanguage, context} = options;
  const contextBlock = context.map((c) => `[${c.sender}]: ${c.text}`).join('\n');

  // function replacers: `$` in user text must stay literal
  const fullPrompt = (options.prompt || DEFAULT_TRANSLATE_PROMPT)
  .replace(/\{\{source_language\}\}/g, () => 'auto')
  .replace(/\{\{target_language\}\}/g, () => targetLanguage)
  .replace(/\{\{context_message_count\}\}/g, () => '' + context.length)
  .replace(/\{\{context_messages\}\}/g, () => contextBlock);

  return fullPrompt + '\n\n---\n' + text;
}

/**
 * Throws `NO_API_KEY`, `EMPTY_RESPONSE`, or the provider's error message.
 */
export async function translateText(options: {
  text: string,
  /** Human-readable language name, e.g. "Spanish". */
  targetLanguage: string,
  context: ContextMessage[],
  settings: AiTranslateSettings,
  fetch?: typeof fetch
}): Promise<string> {
  const {settings} = options;
  if(!settings.apiKey) {
    throw new Error('NO_API_KEY');
  }

  const response = await (options.fetch ?? fetch)(OPENROUTER_CHAT_URL, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${settings.apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://web.telegram.org/k/'
    },
    body: JSON.stringify({
      model: settings.model,
      messages: [{
        role: 'user',
        content: buildTranslatePrompt({...options, prompt: settings.prompt})
      }]
    })
  });

  if(!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${response.status}`);
  }

  const data = await response.json();
  const translated: string = data.choices?.[0]?.message?.content?.trim();
  if(!translated) {
    throw new Error('EMPTY_RESPONSE');
  }

  return translated;
}
