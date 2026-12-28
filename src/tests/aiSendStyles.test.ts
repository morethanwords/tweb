// @vitest-environment ./src/tests/domEnv.ts
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import growth from '@/tests/helpers/growth';
import {beforeAll, describe, expect, test} from 'vitest';
import {
  formatAiSendStyleLabel,
  getAiSendStyleOfChatStyle,
  getAiSendStyleOfRequest,
  getAiSendStyleTab,
  hasTextToRewrite,
  isSameAiSendStyle
} from '@components/chat/aiSendStyles';

const text = {_: 'textWithEntities' as const, text: 'Hello there', entities: [] as any[]};

beforeAll(() => {
  applyLocalLangPack();
});

describe('the request the AI editor saves for sending', () => {
  test('keeps what was asked, never the text or what it was asked of', () => {
    expect(getAiSendStyleOfRequest({
      text,
      richMessage: {_: 'inputRichMessage', pFlags: {}, blocks: []} as any,
      toneNameOrId: 'formal',
      emojify: true,
      proofRead: false,
      translateTo: undefined
    }, 'Formal')).toEqual({toneNameOrId: 'formal', emojify: true, toneTitle: 'Formal'});
    expect(getAiSendStyleOfRequest({text, translateTo: 'en', emojify: false})).toEqual({translateTo: 'en'});
    expect(getAiSendStyleOfRequest({text, proofRead: true})).toEqual({proofRead: true});
  });

  test('names a tone only, and keeps nothing of a prompt, written or not: the server keeps none', () => {
    expect(getAiSendStyleOfRequest({text, translateTo: 'en'}, 'Formal')).toEqual({translateTo: 'en'});
    expect(getAiSendStyleOfRequest({text, customPrompt: 'Be brief', toneNameOrId: 'formal'}, 'Formal')).toBeUndefined();
    expect(getAiSendStyleOfRequest({text, customPrompt: ''})).toBeUndefined();
  });

  test('is nothing for a request that changes nothing', () => {
    expect(getAiSendStyleOfRequest({text})).toBeUndefined();
    expect(getAiSendStyleOfRequest(undefined)).toBeUndefined();
  });

  test('compares by what is asked, whatever it is called', () => {
    expect(isSameAiSendStyle({toneNameOrId: 'formal', toneTitle: 'Formal'}, {toneNameOrId: 'formal'})).toBe(true);
    expect(isSameAiSendStyle({translateTo: 'en', emojify: false}, {translateTo: 'en'})).toBe(true);
    expect(isSameAiSendStyle({translateTo: 'en'}, {translateTo: 'en', emojify: true})).toBe(false);
    expect(isSameAiSendStyle({proofRead: true}, undefined)).toBe(false);
    expect(isSameAiSendStyle(undefined, undefined)).toBe(true);
  });

  test('is read from the server\'s style as the editor asks for it, its tone named as the server names it', () => {
    expect(getAiSendStyleOfChatStyle({
      style: {_: 'inputAiComposeStyle', pFlags: {emojify: true}, tone: {_: 'inputAiComposeToneID', id: 5, access_hash: 7}},
      toneKey: '5',
      toneTitle: 'Pirate'
    })).toMatchObject({
      tone: {_: 'inputAiComposeToneID', id: 5, access_hash: 7},
      toneNameOrId: '5',
      toneTitle: 'Pirate',
      emojify: true
    });
    expect(getAiSendStyleOfChatStyle({
      style: {_: 'inputAiComposeStyle', pFlags: {proofread: true}, tone: {_: 'inputAiComposeToneDefault', tone: 'formal'}, to_lang: 'de'}
    })).toMatchObject({toneNameOrId: 'formal', translateTo: 'de', proofRead: true});
    // * a tone by its link is named once it is found
    expect(getAiSendStyleOfChatStyle({
      style: {_: 'inputAiComposeStyle', pFlags: {}, tone: {_: 'inputAiComposeToneSlug', slug: 'pirate'}}
    }).toneNameOrId).toBeUndefined();
  });

  test('opens the editor on the tab it is made on', () => {
    expect(getAiSendStyleTab({translateTo: 'de', toneNameOrId: 'formal'})).toBe('translate');
    expect(getAiSendStyleTab({proofRead: true})).toBe('fix');
    expect(getAiSendStyleTab({proofRead: true, toneNameOrId: 'formal'})).toBe('style');
    expect(getAiSendStyleTab({emojify: true})).toBe('style');
    expect(getAiSendStyleTab(undefined)).toBe('style');
  });
});

describe('what the AI editor rewrites on sending', () => {
  test.each([
    'Привет, как дела?',
    'see https://telegram.org first',
    '@durov hi',
    '@gif cats',
    '@durov,привет',
    '#tweb、こんにちは',
    'see:https://telegram.org',
    'use /start to begin',
    'مرحبا، كيف حالك؟',
    'ok 👍'
  ])('rewrites a message with words: %s', (message) => {
    expect(hasTextToRewrite(message)).toBe(true);
  });

  test.each([
    '',
    '   ',
    '/start',
    '/remind купить хлеб',
    '/help@SomeBot',
    '/open:https://telegram.org please',
    '👍👍',
    '123 456',
    'https://telegram.org',
    'www.telegram.org',
    'telegram.org',
    't.me/durov',
    'mail@telegram.org',
    '@durov',
    '@gif',
    '#tweb $TON',
    '#日本語',
    '#日本語,#中文',
    '@durov,@telegram',
    '#cafe\u0301ine',
    '#سلام\u200cدنیا',
    'https://telegram.org/' + 'a'.repeat(300),
    '(https://telegram.org/' + 'a'.repeat(300) + ')',
    'example.com/#getting-started',
    'user@www.example.com',
    '(tg://resolve?domain=durov)',
    '(https://localhost/path)',
    '«www.telegram.org»'
  ])('sends as it is a message with nothing to rewrite: %s', (message) => {
    expect(hasTextToRewrite(message)).toBe(false);
  });
});

test('reads a long message once over, whatever it is made of', () => {
  for(const piece of ['a-', '@', 'x', '#a,', 'a.co ', '(a']) {
    expect(growth(hasTextToRewrite, (size) => piece.repeat(size / piece.length), 65536), piece).toBeLessThan(8);
  }
}, 60_000);

describe('the name of a saved request', () => {
  test.each([
    [{toneNameOrId: 'formal', toneTitle: 'Formal'}, '\u2068Formal\u2069 style'],
    [{toneNameOrId: 'formal', toneTitle: 'Formal', emojify: true}, '\u2068Formal\u2069 style with emoji'],
    [{toneNameOrId: '5', translateTo: 'en'}, 'Translation to English'],
    [{toneNameOrId: 'formal', toneTitle: 'Formal', translateTo: 'de'}, '\u2068Formal\u2069 translation to German'],
    [{translateTo: 'pt-BR'}, 'Translation to pt-BR'],
    [{toneNameOrId: '5'}, 'AI Editor'],
    [{translateTo: 'en'}, 'Translation to English'],
    [{proofRead: true}, 'Spelling fix'],
    [{emojify: true}, 'Emoji']
  ])('%j is called %s', (style, label) => {
    expect(formatAiSendStyleLabel(style)).toBe(label);
  });
});
