import {expect, Locator, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {trackBrowserErrors} from './accessibility.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';
import createEmojiReaction from '../src/lib/appManagers/utils/reactions/createEmojiReaction';

type StoryOptions = {
  peer: 'channel' | 'megagroup',
  replyMode?: 'none' | 'boost',
  stealth?: boolean,
  // * a reaction area its author drew on the story: where and how large, in percents of the story
  reactionArea?: {x: number, y: number, w: number, h: number, radius?: number}
};

const AREA_REACTION = createEmojiReaction('🔥');

// * a channel's or a group's story in the viewer, on the sandbox's managers: what the heart sends is recorded there
async function openStory(page: Page, options: StoryOptions) {
  await preparePopupSandbox(page, true, {a11y: true});
  const {reactionArea} = options;
  await seedLocalStories(page, {peer: options.peer, stories: [{
    pFlags: {public: true},
    caption: reactionArea ? 'A caption' : '',
    media_areas: reactionArea && [{
      _: 'mediaAreaSuggestedReaction',
      pFlags: {},
      coordinates: {_: 'mediaAreaCoordinates', rotation: 0, ...reactionArea},
      reaction: AREA_REACTION
    }]
  }], photoId: '9001002'});
  await page.evaluate(async({replyMode, stealth, reactionArea, areaReaction}) => {
    const [{getMockManagers}, {stickerDocument}, {default: apiManagerProxy}] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/lib/apiManagerProxy.ts')
    ]);
    // * an area is drawn once its reaction is among the available ones
    if(reactionArea) {
      apiManagerProxy.mirrors.availableReactions = [{
        _: 'availableReaction',
        pFlags: {},
        reaction: areaReaction.emoticon,
        title: 'Fire',
        static_icon: stickerDocument,
        appear_animation: stickerDocument,
        select_animation: stickerDocument,
        activate_animation: stickerDocument,
        effect_animation: stickerDocument
      }];
    }

    getMockManagers().override({
      appStoriesManager: {
        getStealthMode: () => ({
          _: 'storiesStealthMode',
          active_until_date: stealth ? Math.floor(Date.now() / 1000) + 600 : undefined
        }),
        getReplyMode: () => ({mode: replyMode || 'none', boostsNeeded: 3}),
        sendReaction: (): void => undefined
      },
      appReactionsManager: {
        getAvailableReactionsByMessage: () => ({type: 'chatReactionsAll', reactions: [] as any[]})
      }
    });
  }, {...options, areaReaction: AREA_REACTION});

  const viewer = await openLocalStories(page);
  if(reactionArea) {
    // * held still by its test: a press of Pause is what it checks
    await expect(getReactionArea(viewer)).toBeVisible();
    return viewer;
  }

  await pauseStory(viewer);
  return viewer;
}

const getReactionArea = (viewer: Locator) => viewer.locator('[class*="ViewerStoryMediaAreaReaction"][role="button"]');

// * a press of the pointer at the middle of what is given, taken by whatever lies on top there: `force` skips the check
// * that the element itself would get it
const pressMiddle = (target: Locator) => target.click({force: true});

const getSentReactions = (page: Page) => page.evaluate(async() => {
  const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
  return getMockManagers().calls
  .filter((call: {method: string}) => call.method === 'sendReaction')
  .map((call: {args: any[]}) => call.args[2] ?? null);
});

const getStrip = (viewer: Locator) => viewer.locator('.btn-menu-reactions-container.is-visible');

test('a right click on the heart opens the whole choice, Escape closes it, a tap puts a heart on', async({page}) => {
  const errors = trackBrowserErrors(page);
  const viewer = await openStory(page, {peer: 'channel'});
  const heart = viewer.getByRole('button', {name: 'Reactions', exact: true});
  await heart.click({button: 'right'});
  await expect(getStrip(viewer)).toBeVisible();
  // * nothing is sent by opening it
  expect(await getSentReactions(page)).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(getStrip(viewer)).toHaveCount(0);
  await expect(viewer).toBeVisible();

  // * a press on another control while it is open only closes it: the story stays paused
  await heart.click({button: 'right'});
  await expect(getStrip(viewer)).toBeVisible();
  await viewer.getByRole('button', {name: 'Play', exact: true}).click();
  await expect(getStrip(viewer)).toHaveCount(0);
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

  await heart.click();
  await expect.poll(() => getSentReactions(page)).toEqual([{_: 'reactionEmoji', emoticon: '❤'}]);
  expect(errors).toEqual({pageErrors: [], renderErrors: []});
});

test('the context menu key opens the choice from the heart, and Escape gives the focus back to it', async({page}) => {
  const viewer = await openStory(page, {peer: 'channel'});
  const heart = viewer.getByRole('button', {name: 'Reactions', exact: true});
  await heart.focus();
  await page.keyboard.press('Shift+F10');
  await expect(getStrip(viewer)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(getStrip(viewer)).toHaveCount(0);
  await expect(heart).toBeFocused();
  await expect(viewer).toBeVisible();
});

test('in Stealth Mode the first reaction asks first, once', async({page}) => {
  const viewer = await openStory(page, {peer: 'channel', stealth: true});
  const heart = viewer.getByRole('button', {name: 'Reactions', exact: true});
  await heart.click();
  const warning = page.getByText('You are in Stealth Mode now');
  await expect(warning).toBeVisible();
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(warning).toHaveCount(0);
  expect(await getSentReactions(page)).toEqual([]);

  await heart.click();
  await expect.poll(() => getSentReactions(page)).toEqual([{_: 'reactionEmoji', emoticon: '❤'}]);
  await expect(warning).toHaveCount(0);
});

test('a group whose restrictions boosting lifts shows the locked field, with the heart beside it', async({page}) => {
  const viewer = await openStory(page, {peer: 'megagroup', replyMode: 'boost'});
  await expect(viewer.getByRole('button', {name: /Comments restricted/})).toBeVisible();
  await expect(viewer.getByRole('button', {name: 'Reactions', exact: true})).toBeVisible();
  await expect(viewer.locator('.stories-input')).toHaveCount(0);
});

test('the story holds still while the boost popup loads, and plays on when it does not open', async({page}) => {
  const viewer = await openStory(page, {peer: 'megagroup', replyMode: 'boost'});
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    let answer: (status: undefined) => void;
    (window as any).answerBoostsStatus = () => answer(undefined);
    getMockManagers().override({
      appBoostsManager: {
        getBoostsStatus: () => new Promise((resolve) => {
          answer = resolve;
          (window as any).boostsStatusAsked = true;
        }),
        getMyBoosts: () => ({_: 'premium.myBoosts', my_boosts: [] as any[], chats: [] as any[], users: [] as any[]})
      }
    });
  });
  await viewer.getByRole('button', {name: 'Play', exact: true}).click();
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();

  await viewer.getByRole('button', {name: /Comments restricted/}).click();
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

  // * no status to show: a toast instead of the popup, and the story goes on
  await expect.poll(() => page.evaluate(() => !!(window as any).boostsStatusAsked)).toBe(true);
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
  await page.evaluate(() => (window as any).answerBoostsStatus());
  await expect(page.getByText('Sorry, you can\'t boost this group or channel.')).toBeVisible();
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
});

test('a popup the boost popup hands over to keeps the story still till it closes too', async({page}) => {
  const viewer = await openStory(page, {peer: 'megagroup', replyMode: 'boost'});
  await page.evaluate(async() => {
    const [{getMockManagers}, {default: rootScope}, {CHANNEL_PEER_ID}] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/environment.ts'),
      window.e2eImport('/src/lib/rootScope.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts')
    ]);
    // * every boost already given to another chat: boosting this group means moving one
    rootScope.premium = true;
    getMockManagers().override({
      appBoostsManager: {
        getBoostsStatus: () => ({_: 'premium.boostsStatus', pFlags: {}, level: 1, current_level_boosts: 1, boosts: 2, next_level_boosts: 5, boost_url: 'https://t.me/boost'}),
        getMyBoosts: () => ({
          _: 'premium.myBoosts',
          my_boosts: [{_: 'myBoost', slot: 1, peer: {_: 'peerChannel', channel_id: CHANNEL_PEER_ID.toChatId()}, date: 0, expires: 2e9}],
          chats: [] as any[],
          users: [] as any[]
        })
      }
    });
  });
  await viewer.getByRole('button', {name: 'Play', exact: true}).click();
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();

  await viewer.getByRole('button', {name: /Comments restricted/}).click();
  await page.getByRole('button', {name: 'Boost Group', exact: true}).click();
  const reassign = page.locator('.popup').filter({has: page.getByRole('button', {name: /Reassign/})});
  await expect(reassign).toBeVisible();
  // * the boost popup gone, its own resume asked for: the story still waits under the one that took over
  await expect(page.getByRole('button', {name: 'Boost Group', exact: true})).toHaveCount(0);
  // * the boost popup let go of — the same moment it asks the story to play on
  await expect.poll(() => page.evaluate(async() => {
    const {default: PopupElement} = await window.e2eImport('/src/components/popups/indexTsx.tsx');
    return PopupElement.POPUPS.length;
  })).toBe(1);
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(reassign).toHaveCount(0);
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
});

// * where an area lies, how large and how round, is its author's to say: one drawn over the whole story takes none of
// * the presses meant for the viewer's own header and the caption
test('a reaction area drawn over the whole story takes no press meant for the header or the caption', async({page}) => {
  const viewer = await openStory(page, {peer: 'channel', reactionArea: {x: 50, y: 50, w: 100, h: 100, radius: 0}});
  await pressMiddle(viewer.getByRole('button', {name: 'Pause', exact: true}));
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
  expect(await getSentReactions(page)).toEqual([]);

  await pressMiddle(viewer.locator('[class*="ViewerStoryCaptionTextCell"]'));
  await pressMiddle(viewer.locator('[class*="ViewerStoryHeaderLeft"] .peer-title'));
  // * the name in the header leads to the author and closes the viewer: nothing was sent on the way
  await expect(viewer).toHaveCount(0);
  expect(await getSentReactions(page)).toEqual([]);
});

test('a reaction area under the caption\'s empty part, clear of its text, still sends its reaction', async({page}) => {
  const viewer = await openStory(page, {peer: 'channel', reactionArea: {x: 50, y: 70, w: 30, h: 17}});
  await pauseStory(viewer);
  await pressMiddle(getReactionArea(viewer));
  await expect.poll(() => getSentReactions(page)).toEqual([AREA_REACTION]);
});
