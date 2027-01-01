// @vitest-environment ./src/tests/domEnv.ts
import {createEffect, createMemo, createSignal, getOwner} from 'solid-js';
import {render} from 'solid-js/web';
import I18n, {_i18n, i18n} from '@lib/langPack';
import {setAppWindow} from '@helpers/appWindow';
import Modes from '@config/modes';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import ButtonTsx from '@components/buttonTsx';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import AttachMenuButton from '@components/chat/attachMenuButton';
import RangeSelector from '@components/rangeSelector';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';
import lang from '@/lang';
import pickKeys from '@helpers/object/pickKeys';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const EN_STRINGS = pickKeys(lang, [
  'Cancel',
  'Chat.Input.Attach',
  'Close',
  'Clear',
  'Edit',
  'Search',
  'News',
  'News.Search',
  'AccDescr.Volume',
  'Save'
]);

const KY_STRINGS = {
  'Cancel': 'Жокко чыгаруу',
  'Chat.Input.Attach': 'Тиркөө',
  'Close': 'Жабуу',
  'Clear': 'Тазалоо',
  'Edit': 'Түзөтүү',
  'Search': 'Издөө',
  'News': 'Жаңылыктар',
  'News.Search': 'Жаңылыктардан издөө',
  'AccDescr.Volume': 'Үн көлөмү',
  'Save': 'Сактоо'
};

const AR_STRINGS = {
  'Cancel': 'إلغاء',
  'Chat.Input.Attach': 'إرفاق',
  'Close': 'إغلاق',
  'Clear': 'مسح',
  'Edit': 'تعديل',
  'Search': 'بحث',
  'News': 'الأخبار',
  'News.Search': 'البحث في الأخبار',
  'AccDescr.Volume': 'مستوى الصوت',
  'Save': 'حفظ'
};

function applyPack(langCode: string, entries: Record<string, string>, rtl?: boolean) {
  return applyCachedLangPack(langCode, entries, {rtl});
}

describe('localized attributes on live language switch', () => {
  afterEach(() => {
    document.body.replaceChildren();
    I18n.forceRTL(undefined);
    I18n.applyDirection('en');
    vi.restoreAllMocks();
  });

  test('_i18n updates aria-label and title independently without colliding with .i18n text', async() => {
    await applyPack('en', EN_STRINGS);

    const el = document.createElement('div');
    _i18n(el, 'Cancel');
    _i18n(el, 'Close', undefined, 'aria-label');
    _i18n(el, 'Save', undefined, 'title');
    document.body.append(el);

    expect(el.textContent).toBe('Cancel');
    expect(el.getAttribute('aria-label')).toBe('Close');
    expect(el.getAttribute('title')).toBe('Save');
    expect(el.classList.contains('i18n')).toBe(true);
    expect(el.hasAttribute('data-i18n-attr')).toBe(true);
    expect((I18n.weakMap.get(el) as I18n.IntlElement)?.key).toBe('Cancel');

    await applyPack('ky', KY_STRINGS);
    expect(el.textContent).toBe('Жокко чыгаруу');
    expect(el.getAttribute('aria-label')).toBe('Жабуу');
    expect(el.getAttribute('title')).toBe('Сактоо');

    await applyPack('ar', AR_STRINGS, true);
    expect(document.documentElement.dir).toBe('rtl');
    expect(el.textContent).toBe('إلغاء');
    expect(el.getAttribute('aria-label')).toBe('إغلاق');
    expect(el.getAttribute('title')).toBe('حفظ');
  });

  test('attribute IntlElement stays off .i18n, respects overwrites/removals, re-registers on reuse, and clears cleanly', async() => {
    await applyPack('en', EN_STRINGS);

    const btn = ButtonIcon('close');
    const overwritten = ButtonIcon('close');
    const reused = document.createElement('button');
    const reusedInstance = new I18n.IntlElement({element: reused, key: 'Close', property: 'aria-label'});
    const removed = ButtonIcon('close');
    const cleared = document.createElement('button');
    const child = document.createElement('span');
    child.textContent = 'icon';
    cleared.append(child);
    const clearedInstance = new I18n.IntlElement({element: cleared, key: 'Close', property: 'aria-label'});
    document.body.append(btn, overwritten, reused, removed, cleared);

    expect(btn.classList.contains('i18n')).toBe(false);
    expect(btn.hasAttribute('data-i18n-attr')).toBe(true);
    expect(btn.getAttribute('aria-label')).toBe('Close');

    // Callers like `#new-menu` overwrite `className` after creation; the data marker must survive.
    btn.className = 'replaced-class';
    overwritten.setAttribute('aria-label', 'Bot custom label');
    reused.setAttribute('aria-label', 'Temporary custom label');
    removed.removeAttribute('aria-label');
    clearedInstance.update({key: undefined});

    expect(cleared.hasAttribute('aria-label')).toBe(false);
    expect(cleared.hasAttribute('data-i18n-attr')).toBe(false);
    expect(cleared.firstChild).toBe(child);

    await applyPack('ky', KY_STRINGS);
    expect(btn.getAttribute('aria-label')).toBe('Жабуу');
    expect(overwritten.getAttribute('aria-label')).toBe('Bot custom label');
    expect(overwritten.hasAttribute('data-i18n-attr')).toBe(false);
    expect(reused.getAttribute('aria-label')).toBe('Temporary custom label');
    expect(reused.hasAttribute('data-i18n-attr')).toBe(false);
    expect(removed.hasAttribute('aria-label')).toBe(false);
    expect(cleared.hasAttribute('aria-label')).toBe(false);
    expect(cleared.firstChild).toBe(child);

    // Reusing an instance via update({key}) after an external overwrite re-registers it for future switches.
    reusedInstance.update({key: 'Save'});
    expect(reused.hasAttribute('data-i18n-attr')).toBe(true);
    expect(reused.getAttribute('aria-label')).toBe('Сактоо');

    await applyPack('ar', AR_STRINGS, true);
    expect(reused.getAttribute('aria-label')).toBe('حفظ');
  });

  test('Button, InputSearch, and RangeSelector update aria-label with a11y layer off', async() => {
    expect(Modes.a11y).toBe(false);
    stubComponentGlobals();
    const {default: InputSearch} = await import('@components/inputSearch');
    await applyPack('en', EN_STRINGS);

    const btn = Button('', {ariaLabel: 'Search', noRipple: true});
    const search = new InputSearch({placeholder: 'Search', noPlaceholderAnimation: true});
    const range = new RangeSelector({step: 0.01, ariaLabel: 'AccDescr.Volume'});
    document.body.append(btn, search.container, range.container);

    expect(btn.getAttribute('aria-label')).toBe('Search');
    expect(search.clearBtn.getAttribute('aria-label')).toBe('Clear');
    expect(search.input.getAttribute('aria-label')).toBe('Search');
    expect(range.container.querySelector('input')!.getAttribute('aria-label')).toBe('Volume');

    search.setPlaceholder('News.Search');
    expect(search.input.getAttribute('aria-label')).toBe(lang['News.Search']);

    await applyPack('ky', KY_STRINGS);
    expect(btn.getAttribute('aria-label')).toBe('Издөө');
    expect(search.clearBtn.getAttribute('aria-label')).toBe('Тазалоо');
    expect(search.input.getAttribute('aria-label')).toBe('Жаңылыктардан издөө');
    expect(range.container.querySelector('input')!.getAttribute('aria-label')).toBe('Үн көлөмү');

    search.remove();
  });

  test('JSX button helpers update attributes in place while I18n.format stays untracked', async() => {
    await applyPack('en', EN_STRINGS);

    const host = document.createElement('div');
    document.body.append(host);

    const [dynamicKey, setDynamicKey] = createSignal<'Search' | 'Save'>('Search');
    const [explicitLabel, setExplicitLabel] = createSignal<string | undefined>(undefined);
    let effectRuns = 0;
    let memoRuns = 0;
    let memoSources: unknown[] | null = null;

    const dispose = render(() => {
      const formatted = createMemo(() => {
        memoRuns++;
        const owner = getOwner() as {sources?: unknown[] | null};
        for(let i = 0; i < 100; ++i) I18n.format('News', true);
        memoSources = owner?.sources ?? null;
        return I18n.format('News', true);
      });
      createEffect(() => {
        effectRuns++;
        formatted();
        I18n.format('Close', true);
      });

      return (
        <section ref={(el) => _i18n(el, 'News', undefined, 'aria-label')}>
          <ButtonTsx ariaLabel={dynamicKey()} aria-label={explicitLabel()} noRipple />
          <ButtonTsx.Icon icon="close" noRipple />
          <ButtonIconTsx icon="search" noRipple />
          <div class="label-wrap">{i18n('Cancel')}</div>
        </section>
      );
    }, host);

    const section = host.querySelector('section')!;
    const [dynamicBtn, closeBtn, searchBtn] = Array.from(host.querySelectorAll('button'));
    const labelSpan = host.querySelector('.label-wrap > span')!;

    expect(section.getAttribute('aria-label')).toBe('News');
    expect(dynamicBtn.getAttribute('aria-label')).toBe('Search');
    expect(closeBtn.getAttribute('aria-label')).toBe('Close');
    expect(searchBtn.getAttribute('aria-label')).toBe('Search');
    expect(labelSpan.textContent).toBe('Cancel');
    expect(effectRuns).toBe(1);
    expect(memoRuns).toBe(1);

    await applyPack('ky', KY_STRINGS);

    expect(section.getAttribute('aria-label')).toBe('Жаңылыктар');
    expect(dynamicBtn.getAttribute('aria-label')).toBe('Издөө');
    expect(closeBtn.getAttribute('aria-label')).toBe('Жабуу');
    expect(searchBtn.getAttribute('aria-label')).toBe('Издөө');
    expect(host.querySelector('.label-wrap > span')).toBe(labelSpan);
    expect(labelSpan.textContent).toBe('Жокко чыгаруу');
    // I18n.format() must not subscribe computations to language updates.
    expect(effectRuns).toBe(1);
    expect(memoRuns).toBe(1);
    expect(memoSources).toBeNull();

    setDynamicKey('Save');
    expect(dynamicBtn.getAttribute('aria-label')).toBe('Сактоо');

    setExplicitLabel('Сактоо');
    expect(dynamicBtn.getAttribute('aria-label')).toBe('Сактоо');
    await applyPack('ar', AR_STRINGS, true);
    // Explicit aria-label wins even when it initially matched the formatted translation.
    expect(dynamicBtn.getAttribute('aria-label')).toBe('Сактоо');
    expect(closeBtn.getAttribute('aria-label')).toBe('إغلاق');
    expect(searchBtn.getAttribute('aria-label')).toBe('بحث');

    setExplicitLabel(undefined);
    expect(dynamicBtn.getAttribute('aria-label')).toBe('حفظ');

    dispose();
  });

  test('JSX button wrappers keep localized aria-label across reactive class changes and explicit label clearing', async() => {
    await applyPack('en', EN_STRINGS);

    const host = document.createElement('div');
    document.body.append(host);

    const [explicitLabel, setExplicitLabel] = createSignal<string | undefined>('Custom');
    const [extraClass, setExtraClass] = createSignal('first');

    const dispose = render(() => (
      <>
        <ButtonTsx ariaLabel="Save" aria-label={explicitLabel()} class={extraClass()} noRipple />
        <ButtonTsx.Icon icon="close" aria-label={explicitLabel()} class={extraClass()} noRipple />
        <ButtonIconTsx icon="search" aria-label={explicitLabel()} class={extraClass()} noRipple />
      </>
    ), host);

    const [btn, iconBtn, buttonIconTsx] = Array.from(host.querySelectorAll('button'));
    expect(btn.getAttribute('aria-label')).toBe('Custom');
    expect(iconBtn.getAttribute('aria-label')).toBe('Custom');
    expect(buttonIconTsx.getAttribute('aria-label')).toBe('Custom');

    setExtraClass('second');
    expect(btn.getAttribute('aria-label')).toBe('Custom');
    expect(iconBtn.getAttribute('aria-label')).toBe('Custom');
    expect(buttonIconTsx.getAttribute('aria-label')).toBe('Custom');

    setExplicitLabel(undefined);
    expect(btn.getAttribute('aria-label')).toBe('Save');
    expect(iconBtn.getAttribute('aria-label')).toBe('Close');
    expect(buttonIconTsx.getAttribute('aria-label')).toBe('Search');

    setExtraClass('third');
    expect(btn.getAttribute('aria-label')).toBe('Save');
    expect(iconBtn.getAttribute('aria-label')).toBe('Close');
    expect(buttonIconTsx.getAttribute('aria-label')).toBe('Search');

    await applyPack('ky', KY_STRINGS);
    expect(btn.getAttribute('aria-label')).toBe('Сактоо');
    expect(iconBtn.getAttribute('aria-label')).toBe('Жабуу');
    expect(buttonIconTsx.getAttribute('aria-label')).toBe('Издөө');

    dispose();
  });

  test('AttachMenuButton updates aria-label across prop transitions and live language switches', async() => {
    await applyPack('en', EN_STRINGS);

    const button = new AttachMenuButton;
    button.feedProps({isLoading: false, isReplacingMedia: false});
    document.body.append(button);

    expect(button.getAttribute('aria-label')).toBe('Attach');

    await applyPack('ky', KY_STRINGS);
    expect(button.getAttribute('aria-label')).toBe('Тиркөө');

    button.feedProps({isReplacingMedia: true});
    expect(button.getAttribute('aria-label')).toBe('Түзөтүү');

    await applyPack('ar', AR_STRINGS, true);
    expect(button.getAttribute('aria-label')).toBe('تعديل');

    button.feedProps({isLoading: true});
    expect(button.getAttribute('aria-label')).toBe('إلغاء');

    await applyPack('en', EN_STRINGS);
    expect(button.getAttribute('aria-label')).toBe('Cancel');

    button.feedProps({isLoading: false, isReplacingMedia: false});
    expect(button.getAttribute('aria-label')).toBe('Attach');
  });

  test('elements in an active Document PiP window refresh on language switch', async() => {
    await applyPack('en', EN_STRINGS);

    const pipDoc = document.implementation.createHTMLDocument('pip');
    const textEl = pipDoc.createElement('span');
    const btnEl = pipDoc.createElement('button');
    _i18n(textEl, 'Cancel');
    _i18n(btnEl, 'Close', undefined, 'aria-label');
    _i18n(btnEl, 'Save', undefined, 'title');
    pipDoc.body.append(textEl, btnEl);

    setAppWindow({
      document: pipDoc,
      requestAnimationFrame: window.requestAnimationFrame.bind(window),
      cancelAnimationFrame: window.cancelAnimationFrame.bind(window)
    } as unknown as Window);
    onTestFinished(() => setAppWindow(window));

    expect(textEl.textContent).toBe('Cancel');
    expect(btnEl.getAttribute('aria-label')).toBe('Close');
    expect(btnEl.getAttribute('title')).toBe('Save');

    await applyPack('ky', KY_STRINGS);
    expect(textEl.textContent).toBe('Жокко чыгаруу');
    expect(btnEl.getAttribute('aria-label')).toBe('Жабуу');
    expect(btnEl.getAttribute('title')).toBe('Сактоо');
  });
});
