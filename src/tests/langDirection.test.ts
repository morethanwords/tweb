// @vitest-environment ./src/tests/domEnv.ts
import {createRoot, createMemo} from 'solid-js';
import {compile} from 'sass';
import I18n, {isRTLLangCode} from '@lib/langPack';
import Icon from '@components/icon';
import {getIconMirrorClass} from '@/iconsReverse';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import formatBytes from '@helpers/formatBytes';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

// As released: before that the build's own English replaces the saved one.
vi.mock('@config/debug', async(importOriginal) => ({...await importOriginal<typeof import('@config/debug')>(), IS_BETA: false}));

function applyStoredPack(langCode: string, rtl?: boolean) {
  return applyCachedLangPack(langCode, {Cancel: 'إلغاء'}, {
    rtl,
    localEntries: {
      OK: 'OK.',
      Loading: ' (loading)'
    }
  });
}

describe('language direction', () => {
  const root = document.documentElement;

  afterEach(() => {
    I18n.forceRTL(undefined);
    I18n.applyDirection('en');
    vi.restoreAllMocks();
  });

  test('right-to-left languages are recognised by their base code', () => {
    for(const code of ['ar', 'fa', 'he', 'ur', 'ckb', 'fa-af', 'ar-raw', 'HE']) {
      expect(isRTLLangCode(code)).toBe(true);
    }

    for(const code of ['en', 'ru', 'pt-br', 'uz', 'farsi', '', undefined]) {
      expect(isRTLLangCode(code as string)).toBe(false);
    }
  });

  test('applying a language lays the document out in its direction', () => {
    I18n.applyDirection('fa');
    expect(root.dir).toBe('rtl');
    expect(root.lang).toBe('fa');
    expect(root.classList.contains('is-rtl')).toBe(true);
    expect(I18n.getIsRTL()).toBe(true);

    I18n.applyDirection('de');
    expect(root.dir).toBe('ltr');
    expect(root.lang).toBe('de');
    expect(root.classList.contains('is-rtl')).toBe(false);
    expect(I18n.getIsRTL()).toBe(false);
  });

  test('the reaction row and time follow the interface when the message runs the other way', () => {
    const style = document.createElement('style');
    style.textContent = compile('src/scss/partials/_chatBubble.scss').css;
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.innerHTML = `<div class="message" dir="auto"><span></span>
      <reactions-element class="reactions-like-block">
        <reaction-element>👍</reaction-element>
        <span class="time"><span class="time-inner">10:00</span></span>
      </reactions-element>
    </div>`;
    bubble.append(style);
    document.body.append(bubble);
    onTestFinished(() => bubble.remove());

    for(const [lang, text] of [['en', 'موعد الاجتماع'], ['ar', 'Meeting time']]) {
      I18n.applyDirection(lang);
      bubble.querySelector('.message > span')!.textContent = text;
      expect(getComputedStyle(bubble.querySelector('reactions-element')!).direction).toBe(root.dir);
      expect(getComputedStyle(bubble.querySelector('.time-inner')!).direction).toBe(root.dir);
    }
  });

  test('a forced direction holds until it is lifted', () => {
    I18n.applyDirection('en');
    I18n.forceRTL(true);
    expect(root.dir).toBe('rtl');

    I18n.applyDirection('ru');
    expect(root.dir).toBe('rtl');
    expect(root.lang).toBe('ru');

    I18n.forceRTL(false);
    I18n.applyDirection('he');
    expect(root.dir).toBe('ltr');

    I18n.forceRTL(undefined);
    I18n.applyDirection('he');
    expect(root.dir).toBe('rtl');
  });

  test('forcing direction leaves mounted .i18n fragment arguments intact', async() => {
    await applyStoredPack('en');
    const frag = document.createDocumentFragment();
    const link = document.createElement('a');
    link.href = 'https://example.com';
    link.textContent = 'terms';
    frag.append(link);

    const el = I18n.i18n('Cancel');
    I18n.strings.set('Cancel', {_: 'langPackString', key: 'Cancel', value: 'Read [terms]() now'});
    I18n._i18n(el, 'Cancel', [frag]);
    document.body.append(el);
    expect(el.querySelector('a')?.href).toBe('https://example.com/');

    I18n.forceRTL(true);
    expect(el.querySelector('a')?.href).toBe('https://example.com/');
    expect(el.textContent).toBe('Read terms now');
    el.remove();
  });

  test('what reads the direction reactively follows a switch on the fly', () => {
    createRoot((dispose) => {
      const direction = createMemo(() => I18n.isRTL() ? 'rtl' : 'ltr');
      expect(direction()).toBe('ltr');
      I18n.applyDirection('ar');
      expect(direction()).toBe('rtl');
      dispose();
    });
  });

  test('a pack goes by the server\'s word on its language, by its code where there is none', async() => {
    await applyStoredPack('persian-beta', true);
    expect(root.dir).toBe('rtl');
    expect(I18n.getIsRTL()).toBe(true);

    await applyStoredPack('ar', false);
    expect(root.dir).toBe('ltr');

    await applyStoredPack('fa');
    expect(root.dir).toBe('rtl');

    await applyStoredPack('persian-beta', true);
    I18n.forceRTL(false);
    expect(root.dir).toBe('ltr');
    I18n.forceRTL(undefined);
    expect(root.dir).toBe('rtl');
  });

  test('English standing in for a string a right-to-left pack lacks reads left to right', async() => {
    const isolateOf = (element: HTMLElement) => element.querySelector<HTMLElement>(':scope > span[dir="ltr"]');

    await applyStoredPack('ar');
    const untranslated = I18n.i18n('OK');
    const translated = I18n.i18n('Cancel');
    const joined = I18n.i18n('Loading');
    document.body.append(untranslated, translated, joined);

    expect(isolateOf(untranslated)!.textContent).toBe('OK.');
    expect(untranslated.hasAttribute('dir')).toBe(false);
    expect(isolateOf(translated)).toBeNull();
    expect(joined.firstChild!.textContent).toBe(' ');
    expect(isolateOf(joined)!.textContent).toBe('(loading)');
    expect(joined.textContent).toBe(' (loading)');

    const own = document.createElement('div');
    I18n._i18n(own, 'OK');
    expect(own.hasAttribute('dir')).toBe(false);
    expect(isolateOf(own)!.textContent).toBe('OK.');

    await applyStoredPack('de');
    expect(isolateOf(untranslated)).toBeNull();
    expect(untranslated.textContent).toBe('OK.');

    untranslated.remove();
    translated.remove();
    joined.remove();
  });

  test('icons that point along the line carry the class that mirrors them', () => {
    expect(getIconMirrorClass('arrow_next')).toBe('icon-mirror');
    expect(getIconMirrorClass('arrow_prev')).toBe('icon-mirror');
    expect(getIconMirrorClass('check')).toBeUndefined();

    I18n.applyDirection('ar');
    expect(Icon('send2').classList.contains('icon-mirror')).toBe(true);
    I18n.applyDirection('en');
    expect(Icon('send2').classList.contains('icon-mirror')).toBe(true);
    expect(Icon('check').classList.contains('icon-mirror')).toBe(false);
  });

  test('formatter isolates @usernames, signed numbers and percentages, and mirrors directional arrows in RTL only', () => {
    const render = (input: string, args?: any[], plain?: boolean) => {
      const host = document.createElement('div');
      host.append(...I18n.superFormatter(input, args, undefined, plain) as any);
      return host;
    };

    // LTR leaves output untouched — no extra wrapper spans
    I18n.applyDirection('en');
    const ltrHandle = render('name @%@ removed, +1, %d%, Click %1$s → %2$s', ['Alice', 39, 'A', 'B']);
    expect(ltrHandle.querySelector('span[dir="ltr"]')).toBeNull();
    expect(ltrHandle.querySelector('span.icon-mirror')).toBeNull();

    // RTL isolates LTR tokens and mirrors directional arrows
    I18n.applyDirection('ar');
    const handle = render('name @%@ removed', ['Alice']);
    expect(handle.querySelector('span[dir="ltr"]')?.textContent).toBe('@Alice');
    expect(handle.textContent).toBe('name @Alice removed');

    const literal = render('Add @username here, mail a@b.com');
    const ltrSpans = Array.from(literal.querySelectorAll('span[dir="ltr"]')).map((el) => el.textContent);
    expect(ltrSpans).toEqual(['@username']);
    expect(literal.textContent).toBe('Add @username here, mail a@b.com');

    const signed = render('to %1$s  +%2$d', ['UQC5', 1]);
    expect(signed.querySelector('span[dir="ltr"]')?.textContent).toBe('+1');
    expect(signed.textContent).toBe('to UQC5  +1');

    const percent = render('Downloading… %d%', [39]);
    expect(percent.querySelector('span[dir="ltr"]')?.textContent).toBe('39%');
    expect(percent.textContent).toBe('Downloading… 39%');

    const arrow = render('Click %1$s → %2$s', ['A', 'B']);
    expect(arrow.querySelector('span.icon-mirror')?.textContent).toBe('→');
    expect(arrow.textContent).toBe('Click A → B');

    // `›` is Unicode Bidi_Mirrored — wrapping in `.icon-mirror` would double-mirror it back to `›`.
    const chevron = render('View Profile ›');
    expect(chevron.querySelector('span.icon-mirror')).toBeNull();
    expect(chevron.textContent).toBe('View Profile ›');

    // Adjacent placeholders and un\d placeholders are never corrupted by RTL percent/@ branches
    expect(render('%1$@%2$@', ['Alice', 'Bob']).textContent).toBe('AliceBob');
    expect(render('%s%s', ['Alice', 'Bob']).textContent).toBe('AliceBob');
    const adjShort = render('%1$s%s', ['Alice', 'Bob']);
    expect(adjShort.textContent).toBe('AliceBob');
    expect(adjShort.querySelector('span[dir="ltr"]')).toBeNull();
    expect(render('+%1$d%2$s', [1, 'x']).textContent).toBe('+1x');
    expect(render('+%1$d%2$s', [1, 'x']).querySelector('span[dir="ltr"]')?.textContent).toBe('+1');

    const atUn = render('hi @un1!', [7]);
    expect(atUn.querySelector('span[dir="ltr"]')?.textContent).toBe('@7');
    expect(atUn.textContent).toBe('hi @7!');
    expect(render('@un1').textContent).toBe('@');
    expect(render('+un1 and un1%', [5]).querySelectorAll('span[dir="ltr"]').length).toBe(2);
    expect(render('+un1 and un1%', [5]).textContent).toBe('+5 and 5%');

    // Missing or empty args match plain formatter semantics (drop placeholder, no "undefined")
    expect(render('receive %d% (~%d$)').textContent).toBe('receive % (~$)');
    expect(render('Downloading… %d%', []).textContent).toBe('Downloading… %');
    expect(render('name @%@ removed').textContent).toBe('name @ removed');
    expect(render('to %1$s  +%2$d').textContent).toBe('to   +');

    // Nested formatting with hoisted global regexes stays intact
    const nested = render('**%1$s** and [%2$s → **%3$s**](https://example.com) and %4$s', ['A', 'B', 'C', 'D']);
    expect(nested.textContent).toBe('A and B → C and D');
    expect(nested.querySelector('a span.icon-mirror')?.textContent).toBe('→');

    // Plain mode allocates no RTL wrapper spans
    const plain = render('Downloading… %d% → @username', [39], true);
    expect(plain.querySelector('span')).toBeNull();
    expect(plain.textContent).toBe('Downloading… 39% → @username');
  });

  test('currency amounts carry dir="ltr" and file sizes isolate with <bdi>', () => {
    const usd = paymentsWrapCurrencyAmount(499, 'USD') as HTMLElement;
    expect(usd).toBeInstanceOf(HTMLElement);
    expect(usd.dir).toBe('ltr');
    expect(usd.textContent).toBe('$4.99');
    expect(paymentsWrapCurrencyAmount(499, 'USD', false, false, true)).toBe('$4.99');

    const bytes = formatBytes(10);
    expect(bytes.tagName).toBe('BDI');
    expect(bytes.hasAttribute('dir')).toBe(false);
  });
});
