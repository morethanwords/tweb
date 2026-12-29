import {expect, type Locator, type Page} from '@playwright/test';
import {test} from './workerContext';
import {trackBrowserErrors} from './accessibility.helpers';
import {preparePopupSandbox} from './popupSandbox.helpers';
import type {AiPopupHarness, openAiPopupHarness} from './fixtures/aiEditorPopup';

type AiPopupHarnessOpener = typeof openAiPopupHarness;

declare global {
  interface Window {
    aiPopupHarness: AiPopupHarness
  }
}

async function openHarness(page: Page, options: Parameters<AiPopupHarnessOpener>[0], a11y = false) {
  await preparePopupSandbox(page, true, {a11y});
  await page.evaluate(async(options) => {
    const path = '/e2e/fixtures/aiEditorPopup.ts';
    const {openAiPopupHarness} = await window.e2eImport(path);
    window.aiPopupHarness = openAiPopupHarness(options);
  }, options);
  const popup = page.locator('.popup.active').last();
  await expect(popup).toBeVisible();
  return popup;
}

async function generateWithPrompt(popup: Locator) {
  await popup.getByRole('textbox').fill('Make this clear');
  await popup.getByRole('button', {name: 'Generate', exact: true}).click();
  await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
}

async function open(page: Page, options: Parameters<AiPopupHarnessOpener>[0]) {
  const popup = await openHarness(page, options);
  if(!options.create) await popup.getByRole('button', {name: 'Prompt', exact: true}).press('Enter');
  await generateWithPrompt(popup);
  expect((await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(1);
  if(options.rich) await expect(popup.getByRole('heading', {name: 'Generated heading'})).toBeVisible();
  return popup;
}

for(const rich of [false, true]) for(const action of ['Apply', 'Send', 'Create'] as const) {
  test(`${action} ${rich ? 'rich' : 'plain'} result survives refusal and closes only after success`, async({page}) => {
    const {pageErrors: errors} = trackBrowserErrors(page);
    const popup = await open(page, {rich, create: action === 'Create'});
    if(rich && action === 'Apply') {
      await popup.evaluate(element => Promise.all(element.getAnimations({subtree: true})
      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map(animation => animation.finished.catch(() => {}))));
      await page.screenshot({path: test.info().outputPath('generated-rich.png')});
    }
    const selector = action === 'Create' ? /Add to Message/i : action;
    const button = popup.getByRole('button', {name: selector, exact: action !== 'Create'});
    await button.click();
    await expect(button).toBeDisabled();
    await expect(popup).toBeVisible();
    await page.evaluate(() => window.aiPopupHarness.finish(false));
    await expect(button).toBeEnabled();
    await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
    await button.click();
    await page.evaluate(() => window.aiPopupHarness.finish(true));
    await expect(page.locator('.popup.active')).toHaveCount(0);
    const state = await page.evaluate(() => window.aiPopupHarness.state());
    expect(state.calls).toHaveLength(2);
    expect(state.calls[0]).toEqual(state.calls[1]);
    expect(state.calls[0].action).toBe(`${action === 'Send' ? 'send' : 'apply'}${rich ? '-rich' : ''}`);
    expect(state.calls[0].value).toMatchObject(rich ? {_: 'richMessage', blocks: expect.any(Array)} : {
      text: 'Generated text', entities: [{_: 'messageEntityBold', offset: 0, length: 9}]
    });
    expect(errors).toEqual([]);
  });
}

test('send failure keeps the generated result available for retry', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  const popup = await open(page, {rich: true});
  const send = popup.getByRole('button', {name: 'Send', exact: true});
  await send.click();
  await page.evaluate(() => window.aiPopupHarness.finish('error'));
  await expect(send).toBeEnabled();
  await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('closing during send does not reopen the popup or report a late error', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  const popup = await open(page, {rich: false});
  await popup.getByRole('button', {name: 'Send', exact: true}).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.popup.active')).toHaveCount(0);
  await page.evaluate(() => window.aiPopupHarness.finish('error'));
  await expect(page.locator('.popup.active')).toHaveCount(0);
  expect((await page.evaluate(() => window.aiPopupHarness.state())).calls).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('keyboard tab switching keeps the prompt and regenerates the current result', async({page}) => {
  const popup = await open(page, {rich: true});
  await popup.getByRole('button', {name: 'Fix', exact: true}).press('Space');
  await expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(2);
  await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
  await popup.getByRole('button', {name: 'Style', exact: true}).press('Enter');
  const prompt = popup.getByRole('button', {name: 'Prompt', exact: true});
  await expect(prompt).toHaveCount(1);
  await prompt.press('Enter');
  await expect(popup.getByRole('textbox')).toHaveText('Make this clear');
  await popup.getByRole('button', {name: 'Generate', exact: true}).click();
  await expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(3);
  await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
});

for(const closeBeforeOnline of [false, true]) test(`scheduled AI send respects popup closure=${closeBeforeOnline} and silent toggle`, async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  const popup = await open(page, {rich: true, scheduled: true});
  const send = popup.getByRole('button', {name: 'Send', exact: true});
  await send.click();
  await expect(send).toBeDisabled();
  expect((await page.evaluate(() => window.aiPopupHarness.state())).onlineRequests).toBe(1);
  if(closeBeforeOnline) await page.keyboard.press('Escape');
  await page.evaluate(() => window.aiPopupHarness.finishOnline());
  const picker = page.locator('.popup-date-picker.active');
  if(closeBeforeOnline) {
    await expect(page.locator('.popup.active')).toHaveCount(0);
    expect((await page.evaluate(() => window.aiPopupHarness.state())).calls).toEqual([]);
  } else {
    await expect(picker).toBeVisible();
    await picker.locator('.date-picker-silent').click();
    await picker.locator('.popup-footer button').first().click();
    await expect(picker).toHaveCount(0);
    await expect(send).toBeDisabled();
    const {calls} = await page.evaluate(() => window.aiPopupHarness.state());
    expect(calls).toHaveLength(1);
    expect(calls[0].options).toMatchObject({silent: true, scheduleDate: expect.any(Number)});
    await page.evaluate(() => window.aiPopupHarness.finish(true));
    await expect(page.locator('.popup.active')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

const STYLE_1 = {toneNameOrId: 'tone1', toneTitle: 'Style 1'};
// * another's tone, in no list of the account's
const PIRATE_INPUT = {_: 'inputAiComposeToneID', id: 99, access_hash: 5} as const;
const PIRATE = {...PIRATE_INPUT, _: 'aiComposeTone', pFlags: {}, slug: 'pirate', title: 'Pirate', emoji_id: '1'} as const;
const PIRATE_STYLE = {tone: PIRATE_INPUT, toneNameOrId: '99', toneTitle: 'Pirate'};

// * what the last generation asked for
const expectAsked = (page: Page, asked: Record<string, unknown>) => expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).asked)
.toMatchObject(asked);

const kept = async(page: Page) => (await page.evaluate(() => window.aiPopupHarness.state())).calls
.filter(({action}) => action === 'save-style')
.map(({value}) => value);

test('Always use in this chat keeps what the editor asks for, follows it while on, and never closes the popup', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  const popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {}});
  const alwaysUse = popup.getByRole('checkbox', {name: /Always use in this chat/});
  // * offered only for what the chat can keep, as in tdesktop and iOS: nothing is chosen yet
  await expect(popup.getByRole('button', {name: 'Style 1', exact: true})).toBeVisible();
  await expect(alwaysUse).toHaveCount(0);

  await popup.getByRole('button', {name: 'Style 1', exact: true}).click();
  await expect(alwaysUse).not.toBeChecked();
  await expect(popup.getByText('→ Style 1', {exact: true})).toBeVisible();

  await popup.locator('.row', {hasText: 'Always use in this chat'}).click();
  await expect(alwaysUse).toBeChecked();
  expect(await kept(page)).toEqual([STYLE_1]);

  // * the server keeps no prompt for a chat: it is not offered, and what the chat keeps stays
  await popup.getByRole('button', {name: 'Prompt', exact: true}).press('Enter');
  await expect(alwaysUse).toHaveCount(0);
  await generateWithPrompt(popup);
  await expect(alwaysUse).toHaveCount(0);
  expect(await kept(page)).toEqual([STYLE_1]);

  // * nothing chosen keeps nothing anew: only the switch turns the chat's style off
  await popup.getByRole('button', {name: 'Prompt', exact: true}).press('Enter');
  await expect(alwaysUse).toHaveCount(0);
  expect(await kept(page)).toEqual([STYLE_1]);

  await popup.getByRole('button', {name: 'Fix', exact: true}).click();
  await expect(popup.getByText('→ Fix grammar', {exact: true})).toBeVisible();
  await expect(alwaysUse).toBeChecked();
  expect(await kept(page)).toEqual([STYLE_1, {proofRead: true}]);

  // * a choice made in a frame of its own (the original's emoji): followed all the same
  await popup.getByRole('button', {name: 'Style', exact: true}).click();
  await expect(alwaysUse).toHaveCount(0);
  await popup.locator('[class*="originalCheckbox"]').click();
  await expect(alwaysUse).toBeChecked();
  expect(await kept(page)).toEqual([STYLE_1, {proofRead: true}, {emojify: true}]);

  await alwaysUse.press('Space');
  await expect(alwaysUse).not.toBeChecked();
  await popup.getByRole('button', {name: 'Translate', exact: true}).click();
  await expect(popup.getByText(/^→ /)).toHaveCount(1);
  await expect(popup.getByText(/^→ /)).toBeVisible();
  expect(await kept(page)).toEqual([STYLE_1, {proofRead: true}, {emojify: true}, undefined]);
  await expect(popup).toBeVisible();
  await expect(page.locator('.toast.is-visible')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('emojify is switched with the keyboard, keeps the focus, and the result is announced', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  const popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {}}, true);
  await popup.getByRole('button', {name: 'Style', exact: true}).press('Enter');
  const emojify = popup.getByRole('checkbox', {name: 'emojify'});
  await expect(emojify).toHaveCount(1);
  await expect(emojify).not.toBeChecked();
  // * by the focus: the switch by the original's text is still fading out when the result's one is there
  const focused = emojify.and(popup.locator(':focus'));
  await emojify.press('Space');
  await expect(focused).toHaveAttribute('aria-checked', 'true');
  await expect(popup.getByRole('status').filter({hasText: /^Result$/})).toHaveCount(1);
  await page.keyboard.press('Space');
  await expect(focused).toHaveAttribute('aria-checked', 'false');
  await expect(emojify).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('opened with a kept request, it is on and the popup shows it made; what it cannot show stays kept', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  let popup = await openHarness(page, {rich: false, sendStyle: {saved: {proofRead: true}}});
  await expect(popup.getByRole('button', {name: 'Fix', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByText('Generated text', {exact: true})).toBeVisible();
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  expect(await kept(page)).toEqual([]);

  popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {saved: {toneNameOrId: 'gone', toneTitle: 'Gone'}}});
  await expect(popup.getByRole('button', {name: 'Style 1', exact: true})).toBeVisible();
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toHaveCount(0);
  expect(await kept(page)).toEqual([]);
  await popup.getByRole('button', {name: 'Style 1', exact: true}).click();
  await expect(popup.getByText('→ Style 1', {exact: true})).toBeVisible();
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  expect(await kept(page)).toEqual([STYLE_1]);
  expect(errors).toEqual([]);
});

test('a chat that cannot keep the request leaves the switch off', async({page}) => {
  const popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {refuse: true}});
  const alwaysUse = popup.getByRole('checkbox', {name: /Always use in this chat/});
  await popup.getByRole('button', {name: 'Style 1', exact: true}).click();
  await popup.locator('.row', {hasText: 'Always use in this chat'}).click();
  expect(await kept(page)).toEqual([STYLE_1]);
  await expect(alwaysUse).not.toBeChecked();
});

test('a tone another chose for the chat is in the list as it is, and a fix kept with a tone stays until another choice', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  let popup = await openHarness(page, {rich: false, tones: 2, foreignTone: PIRATE as never, sendStyle: {saved: PIRATE_STYLE}});
  await expect(popup.getByRole('button', {name: 'Pirate', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByText('→ Pirate', {exact: true})).toBeVisible();
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  await expectAsked(page, {toneNameOrId: '99'});
  expect(await kept(page)).toEqual([]);

  // * named by its link alone, kept with a fix: found late, it is what the popup opened with
  popup = await openHarness(page, {rich: false, tones: 2, foreignTone: PIRATE as never, sendStyle: {saved: {
    tone: {_: 'inputAiComposeToneSlug', slug: 'pirate'}, proofRead: true
  }}});
  await expect(popup.getByRole('button', {name: 'Pirate', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  await expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).generations).toBeGreaterThan(0);
  expect(await kept(page)).toEqual([]);

  // * a choice made while it was being found stands, and is no change of the chat's style
  popup = await openHarness(page, {rich: false, tones: 2, foreignTone: PIRATE as never, holdForeignTone: true, sendStyle: {saved: {
    ...PIRATE_STYLE, emojify: true
  }}});
  await popup.getByRole('button', {name: 'Prompt', exact: true}).click();
  await page.evaluate(() => window.aiPopupHarness.releaseForeignTone());
  await expect(popup.getByRole('button', {name: 'Pirate', exact: true})).toHaveAttribute('aria-pressed', 'false');
  await expect(popup.getByRole('button', {name: 'Prompt', exact: true})).toHaveAttribute('aria-pressed', 'true');
  expect(await kept(page)).toEqual([]);

  popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {saved: {...STYLE_1, proofRead: true}}});
  await expect(popup.getByRole('button', {name: 'Style 1', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  await expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).generations).toBeGreaterThan(0);
  expect(await kept(page)).toEqual([]);
  await popup.getByRole('button', {name: 'Style 0', exact: true}).click();
  expect(await kept(page)).toEqual([{toneNameOrId: 'tone0', toneTitle: 'Style 0'}]);
  expect(errors).toEqual([]);
});

test('a translation is made in a style chosen under the languages, as in tdesktop and iOS, and kept with it', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  let popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {}});
  await popup.getByRole('button', {name: 'Translate', exact: true}).click();
  const title = popup.locator('[class*="resultLanguage"]');
  await expect(title).toBeVisible();
  const language = (await title.textContent())!.trim();
  await title.click();

  const picker = page.locator('.popup.selector-picker');
  await expect(picker.getByRole('button', {name: 'Neutral', exact: true})).toHaveAttribute('aria-pressed', 'true');
  await picker.getByRole('button', {name: 'Style 1', exact: true}).click();
  await expect(picker).toBeHidden();
  await expect(title).toHaveText(`${language} (Style 1)`);
  await expect(popup.getByText(`→ Style 1 ${language}`, {exact: true})).toBeVisible();
  await expectAsked(page, {toneNameOrId: 'tone1', translateTo: expect.any(String)});

  await popup.locator('.row', {hasText: 'Always use in this chat'}).click();
  const [style] = await kept(page) as [{translateTo: string}];
  expect(style).toEqual({...STYLE_1, translateTo: expect.any(String)});

  popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {saved: {...STYLE_1, translateTo: 'de'}}});
  await expect(popup.locator('[class*="resultLanguage"]')).toHaveText('German (Style 1)');
  await expect(popup.getByRole('checkbox', {name: /Always use in this chat/})).toBeChecked();
  await expectAsked(page, {toneNameOrId: 'tone1', translateTo: 'de'});
  expect(await kept(page)).toEqual([]);
  // * asked for in its tone while the tone list was still on its way: translated once
  expect((await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(1);

  // * another's tone no list has: asked for as the chat's style names it, once
  const savedForeign = {...PIRATE_STYLE, translateTo: 'de'};
  popup = await openHarness(page, {rich: false, tones: 2, foreignTone: PIRATE as never, sendStyle: {saved: savedForeign}});
  await expect(popup.locator('[class*="resultLanguage"]')).toHaveText('German (Pirate)');
  await expect(popup.getByText('→ Pirate German', {exact: true})).toBeVisible();
  await expectAsked(page, {toneNameOrId: '99', tone: PIRATE_INPUT, translateTo: 'de'});
  expect((await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(1);
  expect(await kept(page)).toEqual([]);

  // * chosen in another tab, it is asked for and kept the same way
  await popup.getByRole('button', {name: 'Style', exact: true}).click();
  await popup.getByRole('button', {name: 'Pirate', exact: true}).click();
  await expect.poll(async() => (await page.evaluate(() => window.aiPopupHarness.state())).generations).toBe(2);
  const {asked} = await page.evaluate(() => window.aiPopupHarness.state());
  expect(asked).toMatchObject({toneNameOrId: '99', tone: PIRATE_INPUT});
  expect(asked.translateTo).toBeUndefined();
  expect(await kept(page)).toEqual([PIRATE_STYLE]);

  // * one no lookup finds any more: translated without it, as tdesktop, and the chat's style is left as it is
  popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {saved: savedForeign}});
  await expect(popup.getByText('→ German', {exact: true})).toBeVisible();
  expect(await kept(page)).toEqual([]);

  // * the way to the styles is a button with the keyboard layer on
  popup = await openHarness(page, {rich: false, tones: 2, sendStyle: {}}, true);
  await popup.getByRole('button', {name: 'Translate', exact: true}).click();
  await popup.locator('button[class*="resultLanguage"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.popup.selector-picker').getByRole('button', {name: 'Neutral', exact: true})).toBeVisible();
  expect(errors).toEqual([]);
});

test('what the popup opens with stands: the "Always use" row does not move as it opens', async({page}) => {
  await openHarness(page, {rich: false});
  const moved = await page.evaluate(async() => {
    window.popupSandbox.closePopups();
    const path = '/e2e/fixtures/aiEditorPopup.ts';
    const {openAiPopupHarness} = await window.e2eImport(path);
    window.aiPopupHarness = openAiPopupHarness({rich: false, sendStyle: {saved: {proofRead: true}}});
    const moved: string[] = [];
    for(const start = performance.now(); performance.now() - start < 500;) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const row = [...document.querySelectorAll('.popup.active .row')].find((row) => row.textContent?.includes('Always use in this chat'));
      const animations = row?.closest('.sidebar-left-section')?.getAnimations({subtree: true})
      .filter((animation) => !(animation instanceof CSSTransition) && !(animation instanceof CSSAnimation));
      moved.push(...(animations || []).map((animation) => ((animation.effect as KeyframeEffect).target as Element).className.toString()));
    }
    return moved;
  });
  expect(moved).toEqual([]);
});

for(const direction of ['ltr', 'rtl'] as const) test(`styles that do not all fit cut the last one in sight in half, those that fit stretch over the row (${direction})`, async({page}) => {
  const measure = () => page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('.popup.active [class*="tonesList"]')!;
    const style = getComputedStyle(list);
    const rtl = style.direction === 'rtl';
    const rect = list.getBoundingClientRect();
    const items = [...list.children].map((item) => {
      const {left, right} = item.getBoundingClientRect();
      return rtl ? [rect.right - right, rect.right - left] : [left - rect.left, right - rect.left];
    });
    return {
      items,
      shown: list.clientWidth,
      paddingEnd: parseFloat(style.paddingInlineEnd),
      minWidth: parseFloat(style.getPropertyValue('--tone-min-width'))
    };
  });

  for(const tones of [12, 1]) {
    await openHarness(page, {rich: false, tones});
    if(direction === 'rtl') await page.evaluate(() => window.popupSandbox.setDirection('rtl'));

    await expect.poll(async() => (await measure()).items.length).toBe(tones + 2);
    const {items, shown, paddingEnd, minWidth} = await measure();
    for(const [start, end] of items) expect(end - start).toBeGreaterThanOrEqual(minWidth - .5);
    if(tones > 1) {
      const cut = items.find(([start, end]) => start < shown && end > shown);
      expect(cut).toBeDefined();
      expect((shown - cut![0]) / (cut![1] - cut![0])).toBeCloseTo(.5, 1);
    } else {
      expect(items[items.length - 1][1]).toBeCloseTo(shown - paddingEnd, 0);
    }

    await page.evaluate(() => window.popupSandbox.setDirection('ltr'));
  }
});

test('"Another example" goes away with the last one, the pointer still over it', async({page}) => {
  const {pageErrors: errors} = trackBrowserErrors(page);
  await preparePopupSandbox(page);
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {default: showViewTonePopup} = await window.e2eImport('/src/components/popups/aiEditorPopup/viewTonePopup/index.tsx');
    const {default: HotReloadGuard} = await window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
    const text = (text: string) => ({_: 'textWithEntities' as const, text, entities: [] as []});
    const example = (num: number) => ({_: 'aiComposeToneExample' as const, from: text(`before ${num}`), to: text(`after ${num}`)});
    getMockManagers().override({aiTonesManager: {fetchExample: async(_tone: unknown, num: number) => example(num)}});
    showViewTonePopup({
      HotReloadGuard,
      isSaved: true,
      savedTones: 1,
      tone: {
        _: 'aiComposeTone', pFlags: {}, id: '1', access_hash: '1', slug: 'style', title: 'Style', prompt: '', author_id: 1,
        example_english: example(0)
      }
    });
  });

  const popup = page.locator('.popup.active').last();
  const another = popup.locator('[class*="anotherExampleButton"]');
  await expect(popup.getByText('after 0')).toBeVisible();
  // the pointer stays where it pressed; how many examples there are is for the client's config to say
  for(let i = 0; i < 5 && await another.evaluateAll((els) => els.some((el) => !el.classList.contains('fade-2-exit-active'))); ++i) {
    const shown = await popup.getByText(/^after \d+$/).textContent();
    await another.click();
    await expect(popup.getByText(shown!, {exact: true})).toHaveCount(0);
    await expect(popup.getByText(/^after \d+$/)).toBeVisible();
  }

  await expect(another).toHaveCount(0);
  expect(errors).toEqual([]);
});
