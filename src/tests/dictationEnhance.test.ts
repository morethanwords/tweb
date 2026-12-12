import type {AiComposeTone, TextWithEntities} from '@layer';
import EnhanceController, {ENHANCE_MIN_BUSY, ENHANCE_TIMEOUT, EnhanceApplyExtra, EnhanceTarget} from '@components/chat/dictation/enhance/controller';
import {getEnhanceStyleOfRequest} from '@components/chat/dictation/enhance/styles';
import type {ChatInputRichMessage} from '@components/chat/inputEditor/types';
import getEnhanceTranslateLanguages from '@components/chat/dictation/enhance/translateLanguages';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));

const text = (value: string, entities: any[] = []): TextWithEntities.textWithEntities => ({_: 'textWithEntities', text: value, entities});
const ok = (value: string) => ({ok: true, data: {resultText: text(value)}});

const formal: AiComposeTone = {_: 'aiComposeTone', pFlags: {}, id: 7, access_hash: 1, slug: 'formal', title: 'Formal'};

function makeTarget(initial: TextWithEntities, rich?: ChatInputRichMessage) {
  let current = initial;
  let revision = 0;
  const extras: EnhanceApplyExtra[] = [];
  const compose = vi.fn<(args: any) => Promise<any>>();
  const busy: Array<[boolean, string?]> = [];
  const applied: Array<[string, string]> = [];
  let refuse = false;
  const target: EnhanceTarget = {
    getText: () => current,
    getRichMessage: () => rich,
    capture: () => {
      const at = revision;
      return () => at === revision;
    },
    applyText: vi.fn(async(next: TextWithEntities, how, _source, extra) => {
      if(refuse || extra?.isUnchanged?.() === false) return false;
      applied.push([next.text, how]);
      extras.push(extra);
      current = next;
    }),
    setBusy: (on, label) => busy.push(label === undefined ? [on] : [on, label]),
    peerId: 1 as PeerId,
    managers: {aiTonesManager: {composeMessageWithAi: compose}} as any
  };
  const failures: string[] = [];
  const controller = new EnhanceController({target, onFailure: (failure) => failures.push(failure), onChange: () => {}});
  return {
    target,
    controller,
    compose,
    busy,
    applied,
    failures,
    extras,
    setText: (value: TextWithEntities) => current = value,
    edit: (value: string) => {
      current = text(value);
      ++revision;
    },
    refuse: (on: boolean) => refuse = on
  };
}

async function settle(promise: Promise<unknown>) {
  await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY);
  await promise;
}

describe('Enhance after a dictation (Telegram for Android\'s styles island)', () => {
  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('the main button at first makes Enhance: the server\'s "voice" tone on the whole text, entities included', async() => {
    const draft = text('so um I will be late', [{_: 'messageEntityBold', offset: 0, length: 2}]);
    const {controller, compose, busy, applied} = makeTarget(draft);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});

    compose.mockResolvedValue(ok('So, I will be late.'));
    const done = controller.apply(controller.lastStyle);
    expect(compose).toHaveBeenCalledWith({text: draft, defaultTone: 'voice'});
    expect(busy).toEqual([[true, 'Enhancing…']]);
    expect(controller.isBusy).toBe(true);
    await settle(done);

    expect(busy).toEqual([[true, 'Enhancing…'], [false]]);
    expect(applied).toEqual([['So, I will be late.', 'enhance']]);
    expect(controller.canRevert).toBe(true);
  });

  test('the busy state lasts 1.2 s at least: a quick answer waits before the new text is written', async() => {
    const {controller, compose, applied} = makeTarget(text('hello'));
    compose.mockResolvedValue(ok('Hello.'));
    const done = controller.apply(controller.lastStyle);
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY - 1);
    expect(applied).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(applied).toEqual([['Hello.', 'enhance']]);
  });

  test('a tone says "Title…" while it works, then the main button repeats it, checked as the applied one', async() => {
    const {controller, compose, busy} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    const style = {kind: 'tone', tone: formal} as const;
    const done = controller.apply(style);
    expect(compose).toHaveBeenCalledWith({text: text('hello there'), toneNameOrId: '7'});
    expect(busy[0]).toEqual([true, 'Formal…']);
    await settle(done);
    expect(controller.lastStyle).toEqual(style);
    expect(controller.isApplied).toBe(true);
  });

  test('styles replace each other: every one is made on the text before the first, not on the last result', async() => {
    const {controller, compose, applied} = makeTarget(text('hello there'));
    compose.mockResolvedValueOnce(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    compose.mockResolvedValueOnce(ok('Hola.'));
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.calls[1][0]).toEqual({text: text('hello there'), translateTo: 'es'});
    expect(applied.map(([value]) => value)).toEqual(['Good day.', 'Hola.']);
  });

  test('revert writes the text before the first style back, and the main button is Enhance again', async() => {
    const {controller, compose, applied} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(false);
  });

  test('while the owner refuses the text (a medium of the draft still uploading): no style is asked for, no Revert', async() => {
    const {target, controller, compose, applied, busy, failures} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    compose.mockClear();
    busy.length = 0;
    let refusing = true;
    target.refuses = vi.fn(() => refusing);

    await settle(controller.apply(controller.lastStyle));
    expect(compose).not.toHaveBeenCalled();
    expect(busy).toEqual([]);
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.canRevert).toBe(true);
    expect(target.refuses).toHaveBeenCalledTimes(2);
    expect(failures).toEqual([]);

    refusing = false;
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
  });

  test('the daily limit: the text stays, the button says what it said before, and the limit is reported', async() => {
    const {controller, compose, applied, failures, busy} = makeTarget(text('hello'));
    compose.mockResolvedValue({ok: false, isPremiumFlood: true});
    await controller.apply({kind: 'tone', tone: formal});
    expect(failures).toEqual(['limit']);
    expect(applied).toEqual([]);
    expect(busy[busy.length - 1]).toEqual([false]);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(false);
  });

  test('any other failure, a blank answer or no answer in 25 s is the generic error; a style applied before stays revertible', async() => {
    const {controller, compose, failures} = makeTarget(text('hello'));
    compose.mockResolvedValueOnce(ok('Hello.'));
    await settle(controller.apply(controller.lastStyle));

    compose.mockResolvedValueOnce({ok: false, isPremiumFlood: false});
    await controller.apply({kind: 'tone', tone: formal});
    compose.mockResolvedValueOnce(ok('   '));
    await controller.apply({kind: 'tone', tone: formal});
    compose.mockReturnValueOnce(new Promise(() => {}));
    const hanging = controller.apply({kind: 'tone', tone: formal});
    await vi.advanceTimersByTimeAsync(ENHANCE_TIMEOUT);
    await hanging;

    expect(failures).toEqual(['error', 'error', 'error']);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    expect(controller.canRevert).toBe(true);
  });

  test('All Styles\' Apply is written like a style, keeps the last style, and can be reverted; the same text changes nothing', async() => {
    const {controller, applied} = makeTarget(text('hello'));
    expect(await controller.applyExternal(text('hello'))).toBe(true);
    expect(applied).toEqual([]);

    expect(await controller.applyExternal(text('Greetings.'))).toBe(true);
    expect(applied).toEqual([['Greetings.', 'enhance']]);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello', 'revert']);
  });

  test('a text the owner could not write (it changed meanwhile) leaves nothing to revert', async() => {
    const {controller, compose, refuse} = makeTarget(text('hello'));
    refuse(true);
    compose.mockResolvedValue(ok('Hello.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(controller.canRevert).toBe(false);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
  });

  test('reset drops the answer under way and ends the busy state', async() => {
    const {controller, compose, busy, applied} = makeTarget(text('hello'));
    let answer: (value: any) => void;
    compose.mockReturnValue(new Promise((resolve) => answer = resolve));
    const done = controller.apply(controller.lastStyle);
    controller.reset();
    expect(busy[busy.length - 1]).toEqual([false]);
    answer(ok('Hello.'));
    await settle(done);
    expect(applied).toEqual([]);
    expect(controller.isBusy).toBe(false);
  });

  test('a style made for a text edited meanwhile is dropped: the edit stays, nothing is said, nothing to revert', async() => {
    const {controller, compose, applied, failures, edit, busy} = makeTarget(text('hello there'));
    let answer: (value: any) => void;
    compose.mockReturnValue(new Promise((resolve) => answer = resolve));
    const done = controller.apply({kind: 'tone', tone: formal});
    edit('hello there, friend');
    answer(ok('Good day.'));
    await settle(done);
    expect(applied).toEqual([]);
    expect(failures).toEqual([]);
    expect(busy[busy.length - 1]).toEqual([false]);
    expect(controller.canRevert).toBe(false);
    expect(controller.lastStyle).toEqual({kind: 'enhance'});
  });

  test('an edit during the busy beat after the answer: dropped all the same, right before it would be written', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    const done = controller.apply({kind: 'tone', tone: formal});
    await vi.advanceTimersByTimeAsync(ENHANCE_MIN_BUSY / 2);
    edit('hello');
    await settle(done);
    expect(applied).toEqual([]);
    expect(controller.canRevert).toBe(false);
  });

  test('a rich text is asked of the structured path, written back as the rich answer, and Revert restores it whole', async() => {
    const input = {_: 'inputRichMessage'} as unknown as ChatInputRichMessage['input'];
    const output = {_: 'richMessage', blocks: ['photo', 'hello there']} as unknown as ChatInputRichMessage['output'];
    const {controller, compose, applied, extras} = makeTarget(text('Photo hello there'), {input, output});
    const answer = {_: 'richMessage', blocks: ['photo', 'Good day.']};
    compose.mockResolvedValue({ok: true, data: {resultText: text('Photo Good day.'), resultRichMessage: answer}});
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(compose).toHaveBeenCalledWith({text: text('Photo hello there'), toneNameOrId: '7', richMessage: input});
    expect(extras[0].richMessage).toBe(answer);

    compose.mockResolvedValue({ok: true, data: {resultText: text('Photo Hola.'), resultRichMessage: answer}});
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.lastCall[0]).toMatchObject({richMessage: input, translateTo: 'es'});

    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Photo hello there', 'revert']);
    expect(extras[extras.length - 1].richMessage).toBe(output);
  });

  test('All Styles\' Apply made in a style the menu has: the main button makes it from then on, checked', async() => {
    const {controller, applied} = makeTarget(text('hello'));
    const style = {kind: 'tone', tone: formal} as const;
    expect(await controller.applyExternal(text('Good day.'), {style})).toBe(true);
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.lastStyle).toEqual(style);
    expect(controller.isApplied).toBe(true);
  });

  test('All Styles\' Apply for a text edited since it opened writes nothing', async() => {
    const {controller, applied, edit, target} = makeTarget(text('hello'));
    const isUnchanged = target.capture();
    edit('hello you');
    expect(await controller.applyExternal(text('Good day.'), {isUnchanged})).toBe(false);
    expect(applied).toEqual([]);
    expect(controller.canRevert).toBe(false);
  });

  test('an edit of a style\'s text forgets the text before it: nothing to revert, the next style is made of the edit', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(controller.canRevert).toBe(true);
    edit('Good day, friend.');
    expect(controller.canRevert).toBe(false);
    expect(controller.isApplied).toBe(false);
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);

    compose.mockResolvedValue(ok('Hola, amigo.'));
    await settle(controller.apply({kind: 'translate', lang: 'es'}));
    expect(compose.mock.calls[1][0]).toEqual({text: text('Good day, friend.'), translateTo: 'es'});
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Good day, friend.', 'revert']);
  });

  test('All Styles\' Apply after an edit of a style\'s text is made of the edit, which Revert brings back', async() => {
    const {controller, compose, applied, edit} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    edit('Good day, friend.');
    expect(controller.take().text).toEqual(text('Good day, friend.'));
    expect(await controller.applyExternal(text('Hi, friend.'))).toBe(true);
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['Good day, friend.', 'revert']);
  });

  test('Revert checks the text again right before it writes: an edit made meanwhile stays, and is not undone later', async() => {
    const {controller, compose, applied, edit, target} = makeTarget(text('hello there'));
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    vi.mocked(target.applyText).mockImplementationOnce(async(_next, _how, _source, extra) => {
      edit('Good day!');
      return extra?.isUnchanged?.() === false ? false : undefined;
    });
    await controller.revert();
    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(target.getText()).toEqual(text('Good day!'));
    expect(controller.canRevert).toBe(false);
  });

  test.each([
    ['a style', 'style'],
    ['All Styles\' Apply', 'external']
  ])('%s: an edit made while the new text is revealed is the person\'s — forgotten as written, nothing to revert', async(_, kind) => {
    const {controller, compose, applied, edit, setText, target} = makeTarget(text('hello there'));
    vi.mocked(target.applyText).mockImplementationOnce(async(next, how, _source, extra) => {
      applied.push([next.text, how]);
      setText(next);
      extra.onWritten();
      edit('Good day, friend.');
    });
    if(kind === 'style') {
      compose.mockResolvedValue(ok('Good day.'));
      await settle(controller.apply({kind: 'tone', tone: formal}));
    } else {
      expect(await controller.applyExternal(text('Good day.'))).toBe(true);
    }

    expect(applied).toEqual([['Good day.', 'enhance']]);
    expect(controller.canRevert).toBe(false);
    expect(controller.take().text).toEqual(text('Good day, friend.'));
  });

  test('All Styles\' Apply goes in place of the text the editor was given, the one before the first style', async() => {
    const {controller, compose, setText, target} = makeTarget(text('hello there'));
    const sources: TextWithEntities[] = [];
    vi.mocked(target.applyText).mockImplementation(async(next, _how, source) => {
      sources.push(source);
      setText(next);
    });
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    setText(text('Good day. See you soon.'));
    const given = controller.take();
    expect(given.text).toEqual(text('hello there'));
    expect(await controller.applyExternal(text('Hi there.'), {source: given, isUnchanged: given.isUnchanged})).toBe(true);
    expect(sources[1]).toEqual(text('hello there'));
  });

  test('All Styles\' Apply with no style before: the text the editor was given is the one Revert brings back', async() => {
    const {controller, applied, setText} = makeTarget(text('hello there'));
    const given = controller.take();
    setText(text('hello there, see you'));
    expect(await controller.applyExternal(text('Good day.'), {source: given})).toBe(true);
    await controller.revert();
    expect(applied[applied.length - 1]).toEqual(['hello there', 'revert']);
  });

  test('a style is asked of the text the owner gives for it (`takeText`), not of the one it draws', async() => {
    const {controller, compose, target} = makeTarget(text('hello there'));
    const takeText = vi.fn(() => text('hello there'));
    target.takeText = takeText;
    expect(controller.hasText).toBe(true);
    expect(takeText).not.toHaveBeenCalled();
    compose.mockResolvedValue(ok('Good day.'));
    await settle(controller.apply({kind: 'tone', tone: formal}));
    expect(takeText).toHaveBeenCalledTimes(1);
    expect(compose).toHaveBeenCalledWith({text: text('hello there'), toneNameOrId: '7'});
  });

  test('nothing to make of a blank text', async() => {
    const {controller, compose} = makeTarget(text('  '));
    await controller.apply(controller.lastStyle);
    expect(compose).not.toHaveBeenCalled();
  });
});

describe('the style an AI editor\'s request stands for', () => {
  const casual: AiComposeTone = {_: 'aiComposeToneDefault', tone: 'casual', title: 'Casual'} as AiComposeTone;

  test('a tone of the account\'s, a translation, Enhance; nothing for what the menu has not', () => {
    const t = text('x');
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7'}, [formal])).toEqual({kind: 'tone', tone: formal});
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: 'casual'}, [formal, casual])).toEqual({kind: 'tone', tone: casual});
    expect(getEnhanceStyleOfRequest({text: t, translateTo: 'de'}, [])).toEqual({kind: 'translate', lang: 'de'});
    expect(getEnhanceStyleOfRequest({text: t, defaultTone: 'voice'}, [])).toEqual({kind: 'enhance'});
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '9'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, customPrompt: 'shorter'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, proofRead: true}, [])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7', emojify: true}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest({text: t, toneNameOrId: '7', translateTo: 'de'}, [formal])).toBeUndefined();
    expect(getEnhanceStyleOfRequest(undefined, [formal])).toBeUndefined();
  });
});

describe('the languages Translate offers', () => {
  test('the one offered first, then the person\'s own (base of a browser tag), then all others, each once', () => {
    const languages = getEnhanceTranslateLanguages('de', ['en', 'en-US', 'fr-CA', 'de']);
    expect(languages.slice(0, 3)).toEqual(['de', 'en', 'fr']);
    expect(new Set(languages).size).toBe(languages.length);
    expect(languages).toContain('es');
  });
});
