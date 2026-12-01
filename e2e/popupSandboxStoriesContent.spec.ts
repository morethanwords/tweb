import {expect} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';
import makeStickerSet from '../src/tests/mocks/stickerSet';

// * the packs of a story's stickers open over the viewer, and the chat behind the viewer is hidden by it: a sticker
// * picked there goes as an answer to the story or nowhere, never to that chat
test('a sticker picked from the packs of a story with no reply field goes to no chat', async({page}) => {
  await preparePopupSandbox(page, true, {a11y: true});
  await seedLocalStories(page, {
    peer: 'channel',
    stories: [{id: 1, caption: ''}],
    photoId: '9001005',
    photoFlags: {has_stickers: true}
  });
  await page.evaluate(async(set) => {
    const [{getMockManagers}, {stickerDocument}, {default: appImManager}] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/lib/appImManager.ts')
    ]);
    getMockManagers().override({
      appStickersManager: {
        getAttachedStickers: () => [set],
        getStickerSet: () => ({_: 'messages.stickerSet', set, documents: [stickerDocument], packs: [] as any[]})
      },
      // * the story has no custom emoji
      appEmojiManager: {getCachedCustomEmojiDocuments: (): any[] => []}
    });

    // * a chat one can write to, open behind the viewer: what it is sent is kept here
    const sent: unknown[] = (window as any).sentToChatBehind = [];
    const input: any = {
      chat: {peerId: 12345},
      sendMessageWithDocument: (options: unknown) => (sent.push(options), true)
    };
    (appImManager as any).chats.push({peerId: 12345, input});
  }, makeStickerSet('8002', {title: 'Story Stickers', short_name: 'story_stickers', hash: 0}));

  const viewer = await openLocalStories(page);
  await pauseStory(viewer);
  await viewer.getByRole('button', {name: 'More', exact: true}).click();
  await page.locator('.btn-menu-item').filter({hasText: 'Story Stickers'}).click();

  const sticker = page.locator('.popup .sticker-set-sticker').first();
  await expect(sticker).toBeVisible();
  await sticker.click();
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).sentToChatBehind.length)).toBe(0);
  // * nothing was sent, so the pack stays open to look at
  await expect(sticker).toBeVisible();
});

// * a repost of a story that is gone (deleted, the client knows) shows itself, with its own caption, as any story does
test('a repost of a deleted story takes its place in the viewer, with its own caption', async({page}) => {
  // * without the keyboard layer: with it the arrows stay with the focused Pause
  await preparePopupSandbox(page, true);
  await seedLocalStories(page, {
    peer: 'channel',
    stories: [
      {id: 1, caption: 'The first story'},
      // * story 99 of the channel is known to no one: a deleted source
      {id: 2, caption: 'The repost', fwd_from: {_: 'storyFwdHeader', pFlags: {}, from_name: 'Somebody', story_id: 99}}
    ],
    photoId: '9001006'
  });

  const viewer = await openLocalStories(page);
  await pauseStory(viewer);
  const caption = viewer.locator('[class*="ViewerStoryCaptionTextCell"]').filter({visible: true});
  await expect(caption).toHaveText('The first story');

  await page.keyboard.press('ArrowRight');
  await expect(caption).toHaveText(/The repost/);
});
