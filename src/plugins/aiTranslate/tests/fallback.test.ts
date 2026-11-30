import type {TextWithEntities} from '@layer';
import {createAiTranslateFallback, FallbackDeps} from '@/plugins/aiTranslate/fallback';

const twe = (text: string): TextWithEntities => ({_: 'textWithEntities', text, entities: []});

function setup(overrides: Partial<FallbackDeps> = {}) {
  const deps: FallbackDeps = {
    canTranslate: () => true,
    translate: vi.fn(async(text: string, lang: string) => `[${lang}] ${text}`),
    detectLanguage: vi.fn(async() => 'ru'),
    ...overrides
  };

  return {deps, fallback: createAiTranslateFallback(deps)};
}

describe('AI translate fallback', () => {
  test('keeps a real Telegram translation', async() => {
    const {deps, fallback} = setup();
    const result = await fallback(Promise.resolve(twe('hello')), 'привет', 'en');
    expect(result.text).toBe('hello');
    expect(deps.translate).not.toHaveBeenCalled();
  });

  test('translates with AI when Telegram hands the text back unchanged', async() => {
    const {deps, fallback} = setup();
    const result = await fallback(twe('привет '), 'привет', 'en');
    expect(result).toEqual(twe('[en] привет'));
    expect(deps.translate).toHaveBeenCalledWith('привет', 'en');
  });

  test('keeps an unchanged result when the text already is in the target language', async() => {
    const {deps, fallback} = setup({detectLanguage: async() => 'en-US'});
    const result = await fallback(twe('hello'), 'hello', 'en');
    expect(result.text).toBe('hello');
    expect(deps.translate).not.toHaveBeenCalled();
  });

  test('translates with AI when Telegram fails, without consulting the detector', async() => {
    const {deps, fallback} = setup();
    const result = await fallback(Promise.reject(new Error('TRANSLATE_REQ_FAILED')), 'привет', 'en');
    expect(result.text).toBe('[en] привет');
    expect(deps.detectLanguage).not.toHaveBeenCalled();
  });

  test('rethrows Telegram\'s error when the AI also fails', async() => {
    const {fallback} = setup({translate: async() => {
      throw new Error('AI down');
    }});
    await expect(fallback(Promise.reject(new Error('TG')), 'привет', 'en')).rejects.toThrow('TG');
  });

  test('returns Telegram\'s (unchanged) result when only the AI fails', async() => {
    const {fallback} = setup({translate: async() => {
      throw new Error('AI down');
    }});
    expect((await fallback(twe('привет'), 'привет', 'en')).text).toBe('привет');
  });

  test('does nothing when not configured', async() => {
    const {deps, fallback} = setup({canTranslate: () => false});
    expect((await fallback(twe('привет'), 'привет', 'en')).text).toBe('привет');
    await expect(fallback(Promise.reject(new Error('TG')), 'привет', 'en')).rejects.toThrow('TG');
    expect(deps.translate).not.toHaveBeenCalled();
  });

  test('caches one AI request per text and language, and forgets failures', async() => {
    let fail = true;
    const translate = vi.fn(async(text: string) => {
      if(fail) throw new Error('once');
      return text.toUpperCase();
    });
    const {fallback} = setup({translate});

    await fallback(twe('abc'), 'abc', 'en'); // fails → falls back to TG result, not cached
    fail = false;
    await fallback(twe('abc'), 'abc', 'en');
    await fallback(twe('abc'), 'abc', 'en');
    await fallback(twe('abc'), 'abc', 'fr');
    expect(translate).toHaveBeenCalledTimes(3);
  });
});
