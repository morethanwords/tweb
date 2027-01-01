import {defineScreenshotStories as defineStories, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';
import {fillStoryInput, openMenuWhenShown, popupOpenedBy, storyGuard} from '../waitForElement';
import type {MyDocument} from '@appManagers/appDocsManager';
import {loadSandboxFile, loadSandboxPhoto, makeSandboxPhotos, makeSendingChat} from './misc';

const MENU_TOGGLE = '.popup-new-media.active .popup-header .btn-menu-toggle';

export async function openNewMedia(
  ctx: PopupStoryContext,
  files: MaybePromise<File[]>,
  type: 'media' | 'document',
  options: {peerId?: PeerId, editMessage?: boolean, caption?: string, menu?: boolean, gifDoc?: MyDocument} = {}
) {
  const current = storyGuard();
  const [{default: showNewMediaPopup}, attachments] = await Promise.all([import('@components/popups/newMedia'), files]);
  if(!current()) return;
  const chat = makeSendingChat(ctx.chat(), options.peerId);
  if(options.editMessage) {
    chat.input = {...chat.input, editMessage: ctx.message()};
  }

  const popup = await popupOpenedBy(() => {
    showNewMediaPopup(chat, attachments, type, !!options.gifDoc, options.gifDoc);
  }, '.popup-new-media.active');
  if(!popup) return;
  if(options.caption) await fillStoryInput('[contenteditable="true"]', options.caption, popup, current);
  if(current() && popup.isConnected) {
    if(options.menu) await openMenuWhenShown(MENU_TOGGLE);
    return popup;
  }
}

export const textFile = (name: string) => new File([name], name, {type: 'text/plain'});

async function loadSandboxVideo() {
  const {default: url} = await import('@/tests/fixtures/ephemeralBot/media/video.mp4?url');
  return loadSandboxFile(url, 'sandbox-video.mp4', 'video/mp4');
}

const stories: Array<Omit<PopupStory, 'group'>> = [
  {
    id: 'newMedia/menu/photo',
    title: 'Attach a photo — its menu, with a caption',
    open: async(ctx) => {
      await openNewMedia(ctx, Promise.all([loadSandboxPhoto('sandbox-photo.jpg')]), 'media', {caption: 'A caption', menu: true});
    }
  },
  {
    id: 'newMedia/menu/album',
    title: 'Attach several photos — the menu',
    open: async(ctx) => {
      await openNewMedia(ctx, makeSandboxPhotos('sandbox-photo', 3), 'media', {menu: true});
    }
  },
  {
    id: 'newMedia/menu/files',
    title: 'Attach photos as files — the menu',
    open: async(ctx) => {
      await openNewMedia(ctx, makeSandboxPhotos('sandbox-photo', 2), 'document', {menu: true});
    }
  },
  {
    id: 'newMedia/menu/paid',
    title: 'Attach a photo to a channel post — the menu offers a price',
    managers: {appProfileManager: {getChannelFull: () => ({_: 'channelFull', pFlags: {paid_media_allowed: true}})}},
    open: async(ctx) => {
      await openNewMedia(ctx, Promise.all([loadSandboxPhoto('sandbox-photo.jpg')]), 'media', {peerId: ctx.peer('channel'), menu: true});
    }
  },
  {
    id: 'newMedia/replaceVideo',
    title: 'Replace the media of a message with a video',
    open: async(ctx) => {
      await openNewMedia(ctx, Promise.all([loadSandboxVideo()]), 'media', {editMessage: true});
    }
  },
  {
    id: 'newMedia/replaceFile',
    title: 'Replace the media of a message with a file',
    open: async(ctx) => {
      await openNewMedia(ctx, [textFile('sandbox-replacement.txt')], 'document', {editMessage: true});
    }
  }
];

defineStories('Composer & bots', stories.map((story) => ({...story, fixtureOnly: true})));

if(import.meta.hot) import.meta.hot.accept();
