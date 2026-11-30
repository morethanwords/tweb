import {buildTranslatePrompt, OPENROUTER_CHAT_URL, translateText} from '@/plugins/aiTranslate/translateService';
import {AI_TRANSLATE_DEFAULTS} from '@/plugins/aiTranslate/settings';

const settings = {...AI_TRANSLATE_DEFAULTS, apiKey: 'sk-test', model: 'some/model'};

const jsonResponse = (status: number, body: any) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async() => body
}) as Response;

describe('buildTranslatePrompt', () => {
  test('fills every placeholder and appends the text', () => {
    const out = buildTranslatePrompt({
      text: 'hola',
      targetLanguage: 'English',
      context: [{sender: 'Ann', text: 'hi'}, {sender: 'Bob', text: 'yo'}],
      prompt: 'to {{target_language}} from {{source_language}}; last {{context_message_count}}:\n{{context_messages}}'
    });
    expect(out).toBe('to English from auto; last 2:\n[Ann]: hi\n[Bob]: yo\n\n---\nhola');
  });

  test('keeps `$` sequences in context literal', () => {
    const out = buildTranslatePrompt({
      text: 'x',
      targetLanguage: 'English',
      context: [{sender: 'A', text: 'costs $& $1 $$'}],
      prompt: '{{context_messages}}'
    });
    expect(out.startsWith('[A]: costs $& $1 $$')).toBe(true);
  });

  test('falls back to the default prompt when empty', () => {
    const out = buildTranslatePrompt({text: 'x', targetLanguage: 'French', context: [], prompt: ''});
    expect(out).toContain('French');
    expect(out).not.toContain('{{');
  });
});

describe('translateText', () => {
  test('posts to OpenRouter and returns the trimmed content', async() => {
    const fetch = vi.fn(async() => jsonResponse(200, {choices: [{message: {content: '  hello \n'}}]}));
    const out = await translateText({text: 'hola', targetLanguage: 'English', context: [], settings, fetch});

    expect(out).toBe('hello');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(OPENROUTER_CHAT_URL);
    expect((init.headers as any).Authorization).toBe('Bearer sk-test');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('some/model');
    expect(body.messages[0].content.endsWith('---\nhola')).toBe(true);
  });

  test('throws NO_API_KEY without calling the network', async() => {
    const fetch = vi.fn();
    await expect(translateText({text: 'x', targetLanguage: 'E', context: [], settings: {...settings, apiKey: ''}, fetch}))
    .rejects.toThrow('NO_API_KEY');
    expect(fetch).not.toHaveBeenCalled();
  });

  test('surfaces the provider error message', async() => {
    const fetch = vi.fn(async() => jsonResponse(401, {error: {message: 'User not found.'}}));
    await expect(translateText({text: 'x', targetLanguage: 'E', context: [], settings, fetch})).rejects.toThrow('User not found.');
  });

  test('falls back to the HTTP status when the error body is not JSON', async() => {
    const fetch = vi.fn(async() => ({ok: false, status: 502, json: async() => {
      throw new SyntaxError();
    }}) as unknown as Response);
    await expect(translateText({text: 'x', targetLanguage: 'E', context: [], settings, fetch})).rejects.toThrow('HTTP 502');
  });

  test('throws EMPTY_RESPONSE on a blank completion', async() => {
    const fetch = vi.fn(async() => jsonResponse(200, {choices: [{message: {content: '   '}}]}));
    await expect(translateText({text: 'x', targetLanguage: 'E', context: [], settings, fetch})).rejects.toThrow('EMPTY_RESPONSE');
  });
});
