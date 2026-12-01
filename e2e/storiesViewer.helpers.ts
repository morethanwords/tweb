import {expect, FrameLocator, Locator, Page} from '@playwright/test';

export type LocalStoriesOptions = {
  /** whose stories: one's own, a channel's or a group's */
  peer: 'self' | 'channel' | 'megagroup',
  /** each story, over the fixture's: its id, caption, flags, media areas, the story it reposts */
  stories: {id?: number, caption?: string, pFlags?: Record<string, true>, media_areas?: object[], fwd_from?: object}[],
  /** the id of the photo drawn for them */
  photoId: string,
  /** the photo's flags: `has_stickers` for one with stickers put on it */
  photoFlags?: Record<string, true>
};

/**
 * Stories of one peer for the viewer, on the popup sandbox's managers: a photo drawn on a canvas, the stories made of
 * it, the story manager's answers for them, and a button "Open local stories" that opens the viewer on the first. A
 * spec answers more, or otherwise, with `getMockManagers().override(...)` after this: the later answer goes first.
 */
export async function seedLocalStories(page: Page, options: LocalStoriesOptions) {
  await page.evaluate(async({peer, stories: shapes, photoId, photoFlags}) => {
    const [fixtures, {seedMirror}, {getMockManagers}, {createStoriesViewerWithProvider}] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/stories/viewer.tsx')
    ]);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 960;
    const painter = canvas.getContext('2d');
    painter.fillStyle = '#234b73';
    painter.fillRect(0, 0, canvas.width, canvas.height);
    const localPhoto = {...fixtures.photo, id: photoId, pFlags: {...fixtures.photo.pFlags, ...photoFlags}, sizes: [{_: 'photoSize', type: 'x', w: 640, h: 960, size: 1000}]};
    seedMirror('thumbs', 'photo' + localPhoto.id, {x: {type: 'x', downloaded: 1000, url: canvas.toDataURL()}});
    const stories = shapes.map((shape) => ({
      ...fixtures.storyItem,
      ...shape,
      media: {_: 'messageMediaPhoto', pFlags: {}, photo: localPhoto}
    }));
    const peerId = peer === 'self' ? fixtures.SELF_PEER_ID : peer === 'channel' ? fixtures.CHANNEL_PEER_ID : fixtures.MEGAGROUP_PEER_ID;
    getMockManagers().override({appStoriesManager: {
      getStealthMode: () => ({_: 'storiesStealthMode'}),
      getPeer: () => peer === 'self' ? fixtures.selfUser : peer === 'channel' ? fixtures.channelChat : fixtures.megagroupChat,
      getStoryById: (_peerId: number, id: number) => stories.find((story) => story.id === id),
      getPeerStories: () => ({
        stories,
        peer: peer === 'self' ? {_: 'peerUser', user_id: fixtures.SELF_PEER_ID} : {_: 'peerChannel', channel_id: peerId.toChatId()}
      }),
      getStoriesById: () => stories,
      getStoriesViews: (): [] => [],
      hasRights: () => false,
      canEditStorySettings: () => false
    }});
    const trigger = document.createElement('button');
    trigger.textContent = 'Open local stories';
    document.body.append(trigger);
    trigger.onclick = () => createStoriesViewerWithProvider({}, {peers: [{peerId, stories, index: 0, count: stories.length}], index: 0, manualLoad: true});
  }, options);
}

/** Opens the viewer of the stories `seedLocalStories` made, in the page or in the frame the client was moved to */
export async function openLocalStories(root: Page | FrameLocator) {
  await root.getByRole('button', {name: 'Open local stories', exact: true}).press('Enter');
  const viewer = root.getByRole('dialog', {name: 'Stories', exact: true});
  await expect(viewer).toBeVisible();
  return viewer;
}

/** Holds the story still, or it plays to its end and the viewer goes */
export async function pauseStory(viewer: Locator) {
  await viewer.getByRole('button', {name: 'Pause', exact: true}).click();
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
}
