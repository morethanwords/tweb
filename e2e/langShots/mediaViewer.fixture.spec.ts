import type {Page} from '@playwright/test';
import {dismissToastAndPopups, fixtureOverlay, openEditor} from './composerHelpers';
import {test} from '../workerContext';
import {clickKey, defineFlows, type Flow} from './flows';
import {waitForKey} from './sandbox';

async function callMediaFixture(page: Page, fn: string, ...args: unknown[]) {
  await page.evaluate(async({fn, args}) => {
    const mod = await window.e2eImport('/e2e/fixtures/mediaLangShots.ts');
    await mod[fn](...args);
  }, {fn, args});
}

const flows: Flow[] = [{
  name: 'photo editor recent sticker and quality',
  query: '&a11y=1',
  setup: async(page) => {
    await callMediaFixture(page, 'overrideRecentAnimatedSticker');
    await openEditor(page, 'newMedia');
  },
  steps: [
    {item: 'editor-stickers-recent', act: async(page) => {
      await clickKey(page, 'MediaEditor.Tab.Stickers');
      await page.locator('.media-editor__stickers-grid-item').first().waitFor({timeout: 10_000});
    }},
    {item: 'editor-sticker-layer', act: async(page) => {
      await page.locator('.media-editor__stickers-grid-item').first().click({timeout: 5_000});
      await page.locator('.media-editor__resizable-container').last().waitFor({timeout: 10_000});
    }},
    {item: 'editor-quality', act: (page) => clickKey(page, 'MediaEditor.Tab.Adjustments')}
  ]
}, {
  name: 'media viewer album and video',
  query: '&a11y=1',
  steps: [
    {item: 'viewer-album', act: async(page) => {
      await callMediaFixture(page, 'openVideoViewer', 'album');
      await page.locator('.media-viewer-whole .ckin__player').waitFor({timeout: 10_000});
    }, surface: '.media-viewer-whole'},
    {item: 'viewer-video-menu', act: (page) => openViewerMenu(page), surface: '.media-viewer-whole'},
    {item: 'viewer-hls-quality', act: async(page) => {
      await page.keyboard.press('Escape');
      await page.locator('.media-viewer-whole video').first().hover({timeout: 5_000});
      await page.locator('.media-viewer-whole .quality-levels-switch-button').click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
    }, surface: '.media-viewer-whole'},
    // PlaybackRateDragTip is desktop-only (!IS_MOBILE)
    {item: 'viewer-speed-drag', viewports: ['desktop'], act: async(page) => {
      await page.keyboard.press('Escape');
      const video = page.locator('.media-viewer-whole .ckin__player video').first();
      await video.evaluate((el: HTMLVideoElement) => {
        el.loop = true;
        void el.play();
      }, undefined, {timeout: 5_000});
      const box = await video.boundingBox({timeout: 5_000});
      await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await page.mouse.down();
      await page.locator('.speed-drag-handler__speed-tip--visible').waitFor({timeout: 5_000});
    }, surface: '.media-viewer-whole'}
  ]
}, {
  name: 'media viewer hls downloads',
  query: '&a11y=1',
  viewports: ['desktop'], // a phone saves from the viewer's menu, with no size to choose
  steps: [
    {item: 'viewer-hls-download', act: async(page) => {
      await callMediaFixture(page, 'openVideoViewer', 'downloads');
      await page.locator('.quality-download-options-button-menu').click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
    }, surface: '.media-viewer-whole'}
  ]
}, {
  name: 'avatar viewer menu',
  query: '&a11y=1',
  steps: [
    {item: 'avatar-self-menu', act: async(page) => {
      await callMediaFixture(page, 'openAvatarViewer', 'selfSecondary');
      await openViewerMenu(page);
    }, surface: '.media-viewer-whole'},
    {item: 'avatar-zoom', viewports: ['desktop'], act: async(page) => {
      await page.keyboard.press('Escape');
      await callMediaFixture(page, 'zoomAvatar');
      await page.locator('.zoom-container.is-visible').waitFor({timeout: 5_000});
    }, surface: '.media-viewer-whole'}
  ]
}, {
  name: 'avatar public and profile photos',
  query: '&a11y=1',
  steps: [
    {item: 'avatar-public', act: async(page) => {
      await callMediaFixture(page, 'openAvatarViewer', 'publicFallback');
      await page.locator('.media-viewer-whole').waitFor({timeout: 10_000});
    }, surface: '.media-viewer-whole'},
    ...['user', 'group', 'channel'].map((kind) => fixtureOverlay(`avatar-toast-${kind}`,
      (page) => callMediaFixture(page, 'triggerProfilePhotoToast', kind), {escape: kind === 'user'})),
    ...['group', 'channel'].map((kind) => fixtureOverlay(`avatar-report-${kind}`,
      (page) => callMediaFixture(page, 'openProfilePhotoReport', kind), {popup: true}))
  ]
}, {
  name: 'rtmp live stream',
  query: '&a11y=1',
  steps: [
    {item: 'rtmp-menu-start', act: async(page) => {
      await callMediaFixture(page, 'openRtmpViewer');
      await openViewerMenu(page, true);
    }, surface: '.media-viewer-whole'},
    {item: 'rtmp-menu-stop', act: async(page) => {
      await page.keyboard.press('Escape');
      await callMediaFixture(page, 'markRtmpRecording');
      await openViewerMenu(page, true);
    }, surface: '.media-viewer-whole'}
  ]
}, {
  name: 'browser catalogue',
  query: '&a11y=1',
  steps: [
    {item: 'browser-catalogue', act: async(page) => {
      await callMediaFixture(page, 'openBrowserCatalogue');
      await page.locator('[class*="BrowserCatalogueSearch"]').waitFor({timeout: 10_000});
    }},
    {item: 'browser-catalogue-expanded', act: (page) => clickKey(page, 'MiniApps.AppsMore')}
  ]
}, {
  name: 'browser tabs',
  query: '&a11y=1',
  steps: [
    {item: 'browser-pdf-menu', act: async(page) => {
      await callMediaFixture(page, 'openBrowserTabs', 2);
      await page.locator('span.sr-only[role="status"]').filter({hasText: /\d/}).first().waitFor({state: 'attached', timeout: 15_000});
      await page.locator('[class*="BrowserHeaderTabIcon"][aria-haspopup="menu"]').last().click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'browser-collapsed-two', act: async(page) => {
      await page.keyboard.press('Escape');
      await page.locator('[data-browser-collapse]').last().click({timeout: 5_000});
    }},
    {item: 'browser-collapsed-many', act: async(page) => {
      await callMediaFixture(page, 'openBrowserTabs', 3);
      await page.locator('[data-browser-collapse]').last().click({timeout: 5_000});
    }}
  ]
}, {
  name: 'in-app browser mini app',
  query: '&a11y=1',
  steps: [
    {item: 'webapp-menu', act: async(page) => {
      await callMediaFixture(page, 'openWebAppWithMenu');
      await page.locator('[class*="BrowserHeaderTabIcon"][aria-haspopup="menu"]').last().click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }},
    {item: 'webapp-download', act: async(page) => {
      await page.keyboard.press('Escape');
      await callMediaFixture(page, 'triggerWebAppDownloadPrompt');
      await page.locator('.popup.active').waitFor({timeout: 10_000});
    }, surface: '.popup'},
    {item: 'webapp-download-manual', act: async(page) => {
      await clickKey(page, 'BotDownloadAccept');
      await waitForKey(page, 'BotDownloadPromptManual', 10_000);
    }, surface: '.popup'}
  ]
}, {
  name: 'pdf viewer warnings and gone tab',
  query: '&a11y=1',
  steps: [
    ...['image', 'part'].map((kind) => fixtureOverlay(`pdf-${kind}-left-out`,
      (page) => callMediaFixture(page, 'openPdfWithWarning', `${kind}LeftOut`), {timeout: 30_000})),
    {item: 'pdf-tab-gone', act: async(page) => {
      await dismissToastAndPopups(page);
      await callMediaFixture(page, 'openPdfTabGone');
      await page.locator('[role="alert"]').waitFor({timeout: 10_000});
    }}
  ]
}, {
  name: 'pdf standalone tab night mode',
  query: '&a11y=1',
  steps: [
    {item: 'pdf-tab-dark-menu', act: async(page) => {
      await callMediaFixture(page, 'openPdfTabNight');
      await page.locator('header .btn-menu-toggle').first().click({timeout: 5_000});
      await page.locator('.btn-menu.active').waitFor({timeout: 10_000});
    }}
  ]
}];

function instantView(touch: boolean): Flow {
  return {
    name: `instant view media url${touch ? ' (touch)' : ''}`,
    query: '&a11y=1',
    viewports: touch ? ['mobile'] : undefined,
    steps: [{
      item: `instant-view-media-url${touch ? '-touch' : ''}`,
      act: async(page) => {
        await callMediaFixture(page, 'openInstantViewWithMediaUrl');
        await page.locator('[class*="MediaViewable"] img').first().click({timeout: 5_000});
        await page.locator('.media-viewer-whole .media-viewer-caption').waitFor({timeout: 10_000});
      },
      surface: '.media-viewer-whole'
    }]
  };
}

flows.push(instantView(false));
defineFlows({runner: 'mediaViewer', surface: 'media', flows});

async function openViewerMenu(page: Page, live = false) {
  const area = live ? '.right-controls' : '.media-viewer-topbar';
  await page.locator(`${area} .btn-menu-toggle:not(.quality-download-options-button-menu):visible`).first().click({timeout: 5_000});
  await page.locator('.btn-menu.active').waitFor({timeout: 5_000});
}

// The shared worker context has a mouse even at the mobile viewport. Touch is detected at module load.
test.describe('touch', () => {
  test.use({freshContext: true, hasTouch: true, isMobile: true});
  defineFlows({runner: 'mediaViewer', surface: 'media', flows: [instantView(true)]});
});
