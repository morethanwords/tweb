import type {Page} from '@playwright/test';
import {dismissToastAndPopups, fixtureOverlay} from './composerHelpers';
import type {JSONContent} from '@tiptap/core';
import type {RichMediaComposerHarness} from '../fixtures/richMediaComposer';
import {clickKey, defineFlows, type Flow} from './flows';
import {waitForKey} from './sandbox';

/*
 * The rich composer's panels, ChatInput states (placeholders, reply/forward/edit/webpage/suggested-post bars & menus,
 * attach menu, AI send styles, slowmode tooltips, unread jump menus, recording mode menu), suggest post popup,
 * dictation UI (no mic), voice recording panel (paused, no mic), autocomplete ephemeral command and emoticons dropdown.
 */

declare global {
  interface Window {
    richMediaComposerHarness: RichMediaComposerHarness
  }
}

const FIELD = '.input-message-input';

async function mountComposer(page: Page) {
  await page.evaluate(async() => {
    const {mountRichMediaComposerHarness} = await window.e2eImport('/e2e/fixtures/richMediaComposer.ts');
    const harness = window.richMediaComposerHarness = mountRichMediaComposerHarness();
    await harness.ready();
  });
}

async function callEditorFixture(page: Page, fn: string, ...args: unknown[]) {
  await page.evaluate(async({fn, args}) => {
    const mod = await window.e2eImport('/e2e/fixtures/editorLangShots.ts');
    await mod[fn](...args);
  }, {fn, args});
}

/** Leaves whatever menu is open and puts `content` in the field */
async function setDocument(page: Page, content: JSONContent[]) {
  await page.keyboard.press('Escape');
  await page.evaluate((content) => window.richMediaComposerHarness.setDocument({type: 'doc', content}), content);
}

/** An empty field with the caret in it, where the toolbar's insert buttons put their block */
async function emptyField(page: Page) {
  await setDocument(page, [{type: 'paragraph'}]);
  await page.locator(FIELD).first().click();
}

const text = (value: string): JSONContent => ({type: 'text', text: value});
const paragraph = (value?: string): JSONContent => ({type: 'paragraph', ...(value && {content: [text(value)]})});

const button = (label: string, attrs: Record<string, unknown>) => ({
  action: 'url', url: '', copyText: '', userId: null as string | null, color: null as string | null, link: false, ...attrs,
  label: [text(label)]
});

/** Two pictures dropped into the field: a collage of photos while they upload */
async function insertPictures(page: Page) {
  await emptyField(page);
  // * the harness counts every upload it was asked for, the earlier flows' too
  const before = await page.evaluate(() => window.richMediaComposerHarness.state().uploads);
  await page.evaluate(async() => {
    const picture = async(color: string) => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const context = canvas.getContext('2d');
      context!.fillStyle = color;
      context!.fillRect(0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
      return new File([blob], color.slice(1) + '.png', {type: 'image/png'});
    };
    void window.richMediaComposerHarness.insertFiles([await picture('#336699'), await picture('#993366')]);
  });
  await page.waitForFunction((before) => window.richMediaComposerHarness.state().uploads === before + 2, before);
  await page.evaluate((before) => window.richMediaComposerHarness.progress(before, 10, 100), before);
}

/** A body cell of the table (by default the middle one of the last row), which puts the table's handles on it */
const clickCell = (page: Page, nth = 4) => page.locator(`${FIELD} td`).nth(nth).click();

function tableRangeMenu(range: [number, number, number, number], menu?: 'Move' | 'DeleteCells') {
  return async(page: Page) => {
    await page.keyboard.press('Escape');
    await callEditorFixture(page, 'selectTableRange', ...range);
    await clickKey(page, 'Chat.Input.Editor.Toolbar.TableCellActions');
    if(menu) await clickKey(page, `Chat.Input.Editor.Toolbar.Table${menu}`, {hover: true});
  };
}

// On mobile the previous selection can scroll the row handles out of view.
const tableRowMenu = tableRangeMenu([2, 0, 2, 2]);

const flows: Flow[] = [{
  name: 'toolbar and blocks',
  query: '&a11y=1',
  setup: mountComposer,
  steps: [
    {item: 'toolbar'},
    {item: 'more-menu', act: async(page) => {
      await setDocument(page, [paragraph('Hello world')]);
      await page.locator(FIELD).first().click();
      await clickKey(page, 'Chat.Input.Editor.Toolbar.More');
    }},
    {item: 'more-menu-heading', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.Heading', {hover: true})},
    {item: 'placeholders', act: (page) => setDocument(page, [
      {type: 'heading', attrs: {level: 1}},
      paragraph('Body text'),
      {type: 'pullquote', content: [{type: 'pullquoteText'}, {type: 'pullquoteCaption'}]},
      {type: 'details', content: [{type: 'detailsSummary'}, {type: 'detailsBody', content: [paragraph()]}]},
      {type: 'blockquote', content: [paragraph(), {type: 'blockquoteCaption'}]},
      {type: 'richFooter'},
      paragraph()
    ])},
    // Quote & pullquote with body text so Author / PullquoteAuthor placeholders show
    {item: 'placeholders-authors', act: async(page) => {
      await setDocument(page, [
        {type: 'pullquote', content: [{type: 'pullquoteText', content: [text('A notable pullquote')]}, {type: 'pullquoteCaption'}]},
        {type: 'blockquote', content: [paragraph('A notable blockquote'), {type: 'blockquoteCaption'}]},
        paragraph()
      ]);
      await page.locator(`${FIELD} [data-blockquote-caption-content]`).first().click().catch(() => {});
    }},
    {item: 'lists-menu', act: async(page) => {
      await setDocument(page, [{type: 'orderedList', content: [{type: 'listItem', content: [paragraph('One')]}]}]);
      await page.locator(FIELD).getByText('One').click();
      await clickKey(page, 'Chat.Input.Editor.Toolbar.Lists');
    }},
    {item: 'lists-number-style', act: (page) => clickKey(page, 'Chat.Input.Editor.List.NumberStyle', {hover: true})},
    {item: 'lists-item-style', act: (page) => clickKey(page, 'Chat.Input.Editor.List.ItemStyle', {hover: true})},
    {item: 'formatting-tooltip', act: async(page) => {
      await setDocument(page, [paragraph('Some formatted words')]);
      await page.locator(FIELD).getByText('Some formatted words').click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.locator('.markup-tooltip').waitFor();
    }},
    {item: 'date-edit-popup', act: async(page) => {
      await setDocument(page, [{
        type: 'paragraph',
        content: [{type: 'text', text: 'Tomorrow 10:00', marks: [{type: 'formattedDate', attrs: {date: 1717286400, pFlags: {}}}]}]
      }]);
      await page.locator(`${FIELD} [data-date]`).first().click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.locator('.markup-tooltip').waitFor();
      // * on a phone the row scrolls along, and this button is past its edge
      await page.locator('.markup-tooltip-row').evaluate((row) => row.lastElementChild!.scrollIntoView());
      await clickKey(page, 'AddDate');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'},
    {item: 'collapsed', act: async(page) => {
      await dismissToastAndPopups(page);
      await setDocument(page, [paragraph('Folded')]);
      await page.evaluate(() => window.richMediaComposerHarness.setExpanded(false));
    }}
  ]
}, {
  name: 'code and formulas',
  query: '&a11y=1',
  setup: mountComposer,
  steps: [
    {item: 'code-block', act: async(page) => {
      await emptyField(page);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.Code');
    }},
    {item: 'code-language', act: (page) => clickKey(page, 'Chat.Input.Editor.CodeLanguage.Choose')},
    {item: 'code-language-custom', act: (page) => clickKey(page, 'Chat.Input.Editor.CodeLanguage.Custom'), surface: '.popup'},
    {item: 'formula', act: async(page) => {
      await page.keyboard.press('Escape');
      await emptyField(page);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.Math');
    }, surface: '.popup'}
  ]
}, {
  name: 'formula sample',
  query: '&a11y=1',
  setup: mountComposer,
  steps: [
    // With no selection the editor replaces the localized example with a random one.
    {item: 'formula-sample', act: async(page) => {
      await setDocument(page, [paragraph('x^2 + y^2')]);
      await page.locator(FIELD).getByText('x^2 + y^2').click();
      await page.keyboard.press('Home');
      await page.keyboard.press('Shift+End');
      await clickKey(page, 'Chat.Input.Editor.Toolbar.Math');
      await page.locator('.popup-rich-math .input-field-input').fill('', {timeout: 4_000});
    }, surface: '.popup'}
  ]
}, {
  name: 'formula tooltip',
  query: '&a11y=1',
  setup: mountComposer,
  steps: [
    {item: 'formula-block-tooltip', act: async(page) => {
      await setDocument(page, [{type: 'blockMath', attrs: {source: 'E = mc^2'}}, paragraph()]);
      const block = page.locator(`${FIELD} [data-block-math]`).first();
      await block.waitFor({timeout: 10_000});
      await block.click({timeout: 4_000});
      await page.locator('.chat-input-math-tooltip-input').fill('', {timeout: 4_000});
    }}
  ]
}, {
  name: 'table',
  setup: mountComposer,
  steps: [
    {item: 'table', act: async(page) => {
      await emptyField(page);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.Table');
      await clickCell(page);
    }},
    {item: 'table-cell-menu', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.TableCellActions')},
    {item: 'table-cell-align', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.TableAlign', {hover: true})},
    {item: 'table-cell-add', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.TableAddCells', {hover: true})},
    {item: 'table-cell-delete', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.TableDeleteCells', {hover: true})},
    {item: 'table-row-menu', act: tableRowMenu},
    {item: 'table-row-move', act: (page) => clickKey(page, 'Chat.Input.Editor.Toolbar.TableMove', {hover: true})},
    {item: 'table-row-move-down', act: tableRangeMenu([0, 0, 0, 2], 'Move')},
    {item: 'table-col-move', act: tableRangeMenu([0, 1, 2, 1], 'Move')},
    {item: 'table-delete-rows', act: tableRangeMenu([0, 0, 1, 2], 'DeleteCells')},
    {item: 'table-delete-cols', act: tableRangeMenu([0, 0, 2, 1], 'DeleteCells')},
    {item: 'table-merged-menu', act: async(page) => {
      await tableRowMenu(page);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.TableUniteCells');
      await clickCell(page, -1);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.TableCellActions');
    }},
    // a narrow window scrolls the table, and the whole table's menu handle with it out of sight
    {item: 'table-menu', act: async(page) => {
      await page.keyboard.press('Escape');
      await clickCell(page, 0);
      await clickKey(page, 'Chat.Input.Editor.Toolbar.TableSelectTable');
      await clickKey(page, 'Chat.Input.Editor.Toolbar.TableCellActions');
    }, viewports: ['desktop']}
  ]
}, {
  name: 'buttons and media',
  query: '&a11y=1',
  setup: mountComposer,
  steps: [
    // align: 'left' so ButtonRow.AlignCenter is visible in the menu
    {item: 'button-row-menu', act: async(page) => {
      await setDocument(page, [paragraph('Buttons'), {type: 'buttonRow', attrs: {align: 'left', buttons: [
        button('Copy', {action: 'copy', copyText: 'TELEGRAM'}),
        button('Open', {url: 'https://telegram.org'})
      ]}}]);
      await page.locator('.chat-input-button-row-menu').first().click();
    }},
    {item: 'media-uploading', act: insertPictures},
    {item: 'media-collage', act: async(page) => {
      await page.evaluate(() => {
        window.richMediaComposerHarness.finish(0);
        window.richMediaComposerHarness.finish(1);
      });
      await page.locator(`${FIELD} img`).first().click();
    }},
    {item: 'media-item-menu', act: (page) => clickKey(page, 'MultiAccount.More')},
    {item: 'media-slideshow', act: async(page) => {
      await clickKey(page, 'Chat.Input.Editor.Toolbar.ShowAsSlideshow');
      // the slideshow keeps its block selected; the pointer over it shows its arrows
      const box = await page.locator(`${FIELD} img`).last().boundingBox();
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 3);
    }},
    {item: 'media-slideshow-menu', act: (page) => clickKey(page, 'MultiAccount.More')},
    {item: 'media-upload-failed', act: async(page) => {
      await insertPictures(page);
      await page.evaluate(() => {
        const {uploads} = window.richMediaComposerHarness.state();
        window.richMediaComposerHarness.finish(uploads - 2, false);
      });
    }}
  ]
}, {
  name: 'upload states',
  query: '&a11y=1',
  steps: [
    {item: 'media-upload-preparing', act: async(page) => {
      await callEditorFixture(page, 'mountPreparingUploadField');
      await page.locator('.langshots-preparing-host [role="progressbar"]').first().waitFor({timeout: 10_000});
    }},
    {item: 'media-upload-processing', act: async(page) => {
      await callEditorFixture(page, 'advancePreparingToProcessing');
      await waitForKey(page, 'RichMessage.Upload.Processing', 10_000);
    }}
  ]
}, {
  name: 'map preview',
  query: '&a11y=1',
  steps: [
    {item: 'map-preview', act: async(page) => {
      await callEditorFixture(page, 'mountMapPreviewFixture');
      await page.locator('.langshots-map-host img').waitFor({timeout: 5_000});
    }}
  ]
}, {
  name: 'suggest post popup',
  query: '&a11y=1',
  steps: [
    {item: 'suggest-post-change', act: async(page) => {
      await callEditorFixture(page, 'openSuggestPostChangePopup');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'},
    {item: 'suggest-post-min-offer', act: async(page) => {
      await page.locator('.popup.active input[type="number"]').first().fill('1');
    }, surface: '.popup'}
  ]
}, {
  name: 'dictation live text',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountLiveTextFixture'),
  steps: [
    {item: 'dictation-listening'},
    {item: 'dictation-downloading', act: (page) => callEditorFixture(page, 'setDictationDownloadStatus', 'downloading')},
    {item: 'dictation-progress', act: (page) => callEditorFixture(page, 'setDictationDownloadStatus', 'progress')}
  ]
}, {
  name: 'dictation languages',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountDictationFixture', 'listening'),
  steps: [
    {item: 'dictation-lang-menu', act: async(page) => {
      await clickKey(page, 'Dictation.Detecting');
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    ...['no', 'ar', 'ru'].map((lang) => ({
      item: `dictation-variants-${lang}`,
      act: async(page: Page) => {
        const {name, variant} = await page.evaluate(async(lang) => {
          // On narrow screens the previous submenu covers the next language row.
          const {default: menus} = await window.e2eImport('/src/helpers/contextMenuController.ts');
          menus.closeMenusByLevel(2);
          const {getLanguageName, getVariantFullName} = await window.e2eImport('/src/components/chat/dictation/languageNames.ts');
          const {getTinyAsrVariants} = await window.e2eImport('/src/lib/dictation/tinyasr/catalog.ts');
          return {name: getLanguageName(lang), variant: getVariantFullName(getTinyAsrVariants(lang)[1])};
        }, lang);
        await page.locator('.btn-menu.active .submenu-trigger', {hasText: name}).first().hover({timeout: 5_000});
        await page.locator('.btn-menu-submenu.active .btn-menu-item', {hasText: variant}).first().waitFor({timeout: 5_000});
      }
    }))
  ]
}, {
  name: 'dictation busy',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountDictationFixture'),
  steps: [
    {item: 'dictation-enhancing', act: async(page) => {
      await page.keyboard.press('Escape');
      await clickKey(page, 'Dictation.Enhance');
      await waitForKey(page, 'Dictation.Enhancing');
    }}
  ]
}, {
  name: 'dictation styles',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountDictationFixture'),
  steps: [
    {item: 'dictation-enhance-menu', act: async(page) => {
      await clickKey(page, 'Dictation.EnhanceSelectStyle');
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'dictation-enhance-applying', act: async(page) => {
      await page.locator('.btn-menu.active .btn-menu-item', {hasText: 'Formal'}).first().click({timeout: 4_000});
      await waitForKey(page, 'Dictation.EnhanceApplying');
    }},
    {item: 'dictation-enhance-limit', act: async(page) => {
      await callEditorFixture(page, 'cancelPendingEnhance');
      await dismissToastAndPopups(page);
      await callEditorFixture(page, 'showDictationEnhanceLimit');
      await page.locator('.toast.is-visible').waitFor({timeout: 10_000});
    }, surface: '.toasts-container'},
    ...['Failed', 'Network', 'Unavailable'].map((error) => fixtureOverlay(`dictation-toast-${error.toLowerCase()}`,
      (page) => callEditorFixture(page, 'showDictationFailureToast', `Dictation.${error}`)))
  ]
}, {
  name: 'voice panel and ephemeral command',
  query: '&a11y=1',
  steps: [
    {item: 'ephemeral-command', act: (page) => callEditorFixture(page, 'mountVoiceRecordingAndAutocomplete')},
    {item: 'voice-paused', act: (page) => callEditorFixture(page, 'showVoicePanel')}
  ]
}, {
  name: 'emoticons dropdown states',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountEmoticonsFixture'),
  steps: [
    {item: 'emoticons-stickers-faved', act: async(page) => {
      await callEditorFixture(page, 'selectEmoticonsTab', 'stickers');
      await page.locator('.emoji-dropdown .super-sticker img').nth(1).waitFor({timeout: 10_000});
    }},
    {item: 'emoticons-stickers-clear-recent', act: async(page) => {
      await clickKey(page, 'ClearRecentStickersAlertTitle');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'}
  ]
}, {
  name: 'emoticons empty searches',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountEmoticonsFixture'),
  steps: ['stickers', 'emoji', 'gifs'].map((tab) => ({
    item: `emoticons-${tab}-not-found`,
    act: async(page: Page) => {
      await callEditorFixture(page, 'selectEmoticonsTab', tab);
      const active = page.locator('.emoji-dropdown .emoticons-container.active');
      await active.locator('.emoticons-search-input').fill('quasar', {timeout: 4_000});
      await active.locator('.emoticons-not-found').waitFor({timeout: 5_000});
    }
  }))
}, {
  name: 'chat input placeholders',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: [
    'welcome', 'comment', 'monoforum-cant-change', 'monoforum-choose', 'off-thread',
    'anonymous', 'stealth', 'story-reply', 'story-comment', 'forum-general', 'agent', 'paid-stars'
  ].map((kind) => ({
    item: `placeholder-${kind}`,
    act: (page) => callEditorFixture(page, 'setChatInputPlaceholderCase', kind)
  }))
}, {
  name: 'chat input helpers: AI style menus',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: ['fix', 'translate', 'withEmoji'].map((kind) => ({
    item: `ai-style-menu-${kind}`,
    act: async(page: Page) => {
      await dismissToastAndPopups(page);
      await callEditorFixture(page, 'setAiSendStyleCase', kind, true);
      await page.locator('.chat-input-main .btn-send').first().click({button: 'right', timeout: 4_000});
      await page.locator('.menu-send.active').waitFor({timeout: 5_000});
    }
  }))
}, {
  name: 'attachment previews in the forward bar',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: ['album', 'video', 'sticker', 'map'].map((kind) => ({
    item: `helper-forward-${kind}`,
    act: (page: Page) => callEditorFixture(page, 'setChatInputHelperCase', `forward-${kind}`)
  }))
}, {
  name: 'chat input helpers and menus',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: [
    {item: 'helper-reply-voice', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'reply-voice')},
    {item: 'helper-reply-round', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'reply-round')},
    {item: 'helper-reply-quote', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'reply-quote')},
    {item: 'helper-edit', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'edit')},
    {item: 'helper-edit-discard', act: async(page) => {
      await callEditorFixture(page, 'setChatInputHelperCase', 'edit-discard');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'},
    {item: 'helper-forward-menu', act: async(page) => {
      await dismissToastAndPopups(page);
      await callEditorFixture(page, 'setChatInputHelperCase', 'forward-menu');
    }},
    {item: 'helper-forward-hidden', act: async(page) => {
      await clickKey(page, 'Chat.Alert.Forward.Action.Hide1');
    }},
    {item: 'helper-webpage-menu', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'webpage-menu')},
    {item: 'helper-suggested-no-conditions', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'suggested-no-conditions')},
    {item: 'helper-suggested-no-conditions-change', act: (page) => callEditorFixture(page, 'setChatInputHelperCase', 'suggested-no-conditions-change')},
    {item: 'attach-rich-menu', act: async(page) => {
      await callEditorFixture(page, 'prepareRichAttachMenu');
      await page.locator('.chat-input-main .attach-file').first().click({timeout: 4_000});
      await page.locator('.btn-menu.active:not(.reply-line-menu)').waitFor({timeout: 5_000});
    }}
  ]
}, {
  name: 'chat input controls',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: [
    {item: 'control-subscribe', act: (page) => callEditorFixture(page, 'setChatInputControlBar', 'subscribe')},
    {item: 'control-join-request', act: (page) => callEditorFixture(page, 'setChatInputControlBar', 'joinRequest')},
    {item: 'control-open-bot', act: (page) => callEditorFixture(page, 'setChatInputControlBar', 'openBot')}
  ]
}, {
  name: 'chat input unread and recording',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: [
    {item: 'jump-read-mentions', act: async(page) => {
      await callEditorFixture(page, 'showChatInputJumpButtons');
      await page.locator('[data-langshots-jump="mention"]').first().click({button: 'right', timeout: 4_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'jump-read-reactions', act: async(page) => {
      await page.keyboard.press('Escape');
      await page.locator('[data-langshots-jump="reaction"]').first().click({button: 'right', timeout: 4_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'jump-read-poll-votes', act: async(page) => {
      await page.keyboard.press('Escape');
      await page.locator('[data-langshots-jump="pollVote"]').first().click({button: 'right', timeout: 4_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'record-menu-video', act: async(page) => {
      await page.keyboard.press('Escape');
      await callEditorFixture(page, 'setChatInputRecordState', 'voice');
      await page.locator('.chat-input-main .btn-send').first().click({button: 'right', timeout: 4_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'record-menu-voice', act: async(page) => {
      await page.keyboard.press('Escape');
      await callEditorFixture(page, 'setChatInputRecordState', 'video');
      await page.locator('.chat-input-main .btn-send').first().click({button: 'right', timeout: 4_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'record-dictation-mic', act: async(page) => {
      await page.keyboard.press('Escape');
      await callEditorFixture(page, 'setChatInputRecordState', 'dictationMic');
    }},
    {item: 'record-discard-popup', act: async(page) => {
      await callEditorFixture(page, 'setChatInputRecordState', 'discardPopup');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'}
  ]
}, {
  name: 'chat input ai styles and slowmode',
  query: '&a11y=1',
  setup: (page) => callEditorFixture(page, 'mountChatInputFixture'),
  steps: [
    ...(['fix', 'style', 'translate', 'withEmoji', 'stop'] as const).map((kind) => ({
      item: `ai-send-${kind}`,
      act: async(page: Page) => {
        await dismissToastAndPopups(page);
        await callEditorFixture(page, 'setAiSendStyleCase', kind);
      }
    })),
    ...(['styleMissing', 'premiumFlood', 'error'] as const).map((kind) => ({
      item: `ai-send-toast-${kind}`,
      act: async(page: Page) => {
        await dismissToastAndPopups(page);
        await callEditorFixture(page, 'setAiSendStyleCase', kind);
        await page.locator('.toast.is-visible').waitFor({timeout: 10_000});
      },
      surface: '.toasts-container'
    })),
    {item: 'slowmode-few', act: async(page) => {
      await dismissToastAndPopups(page);
      await callEditorFixture(page, 'showSlowModeTooltip', 'few');
    }},
    {item: 'slowmode-too-long', act: async(page) => {
      await dismissToastAndPopups(page);
      await callEditorFixture(page, 'showSlowModeTooltip', 'tooLong');
    }}
  ]
}];

defineFlows({runner: 'editor', surface: 'editor', flows});
