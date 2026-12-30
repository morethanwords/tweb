import {expect, Locator, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox, setServerTimeOffset, trackBrowserErrors} from './popupSandbox.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';
import makeStickerSet from '../src/tests/mocks/stickerSet';
import createEmojiReaction from '../src/lib/appManagers/utils/reactions/createEmojiReaction';

test.describe('stories content', () => {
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
        appEmojiManager: {getCachedCustomEmojiDocuments: (): any[] => []}
      });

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
    await expect(sticker).toBeVisible();
  });

  test('a repost of a deleted story takes its place in the viewer, with its own caption', async({page}) => {
    // * without the keyboard layer: with it the arrows stay with the focused Pause
    await preparePopupSandbox(page, true);
    await seedLocalStories(page, {
      peer: 'channel',
      stories: [
        {id: 1, caption: 'The first story'},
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
});

test.describe('a story opened from a chat', () => {
  async function prepare(page: Page) {
    await preparePopupSandbox(page, true);
    await seedLocalStories(page, {peer: 'channel', stories: [{id: 1, caption: 'The first story'}], photoId: '9001007'});
  }

  const getViewers = (page: Page) => page.getByRole('dialog', {name: 'Stories', exact: true, includeHidden: true});

  test('opens without waiting for the other stories of its peer', async({page}) => {
    await prepare(page);
    await page.evaluate(async() => {
      const [{getMockManagers}, {CHANNEL_PEER_ID}, {createStoriesViewerWithPeer}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/stories/viewer.tsx')
      ]);
      getMockManagers().override({appStoriesManager: {getPeerStories: () => new Promise(() => {})}});
      createStoriesViewerWithPeer({peerId: CHANNEL_PEER_ID, id: 1});
    });

    await expect(getViewers(page)).toBeVisible();
  });

  test('pressed again before it comes, opens one viewer', async({page}) => {
    await prepare(page);
    await page.evaluate(async() => {
      const [{getMockManagers}, {CHANNEL_PEER_ID, storyItem}, {createStoriesViewerWithPeer}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/stories/viewer.tsx')
      ]);
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => answer = resolve);
      getMockManagers().override({appStoriesManager: {
        getStoryById: async(_peerId: number, id: number) => {
          await answered;
          return {...storyItem, id};
        }
      }});
      const opening = [2, 1, 1].map((id) => createStoriesViewerWithPeer({peerId: CHANNEL_PEER_ID, id}));
      answer();
      await Promise.all(opening);
      // held already, it comes at once, and is still unseen as it is pressed again
      await createStoriesViewerWithPeer({peerId: CHANNEL_PEER_ID, id: 1});
    });

    await expect(getViewers(page).first()).toBeVisible();
    await expect(getViewers(page)).toHaveCount(1);

    // the second press on a link comes here later, when the viewer is on the screen
    const openAgain = () => page.evaluate(async() => {
      const [{CHANNEL_PEER_ID}, {createStoriesViewerWithPeer}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/stories/viewer.tsx')
      ]);
      await createStoriesViewerWithPeer({peerId: CHANNEL_PEER_ID, id: 1});
    });
    await openAgain();
    await page.waitForTimeout(500);
    await expect(getViewers(page)).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(getViewers(page)).toHaveCount(0);
    await openAgain();
    await expect(getViewers(page)).toBeVisible();
  });
});

test.describe('stories window focus', () => {
  const getReadStories = (page: Page) => page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    return getMockManagers().calls
    .filter((call: {method: string}) => call.method === 'readStories')
    .map((call: {args: any[]}) => call.args[1] as number);
  });

  test('a story that comes up in a window out of focus waits for the focus to play and to be read', async({page}) => {
    await preparePopupSandbox(page, true, {a11y: true});
    await seedLocalStories(page, {peer: 'channel', stories: [{id: 1, caption: ''}, {id: 2, caption: ''}], photoId: '9001004'});
    const viewer = await openLocalStories(page);
    await pauseStory(viewer);
    await viewer.getByRole('button', {name: 'Play', exact: true}).click();
    await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
    await expect.poll(() => getReadStories(page)).toEqual([1]);

    // * a headless window never loses the focus: what it is told when the user switches to another one
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

    await page.evaluate(async() => {
      const [{default: rootScope}, {CHANNEL_PEER_ID}] = await Promise.all([
        window.e2eImport('/src/lib/rootScope.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts')
      ]);
      rootScope.dispatchEvent('story_deleted', {peerId: CHANNEL_PEER_ID, id: 1});
    });
    await expect(viewer.locator('[class*="_ViewerStorySlidesSlide_"]')).toHaveCount(1);
    await page.waitForTimeout(500);
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
    expect(await getReadStories(page)).toEqual([1]);

    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
    // A second read in the same five-second window is debounced, even after playback resumes.
    await expect.poll(() => getReadStories(page), {timeout: 15_000}).toEqual([1, 2]);
  });

  test('a reply typed under one story is not carried to the next, and is back with its own', async({page}) => {
    await preparePopupSandbox(page, true, {a11y: true});
    await seedLocalStories(page, {
      peer: 'megagroup',
      stories: [{id: 1, pFlags: {public: true}}, {id: 2, pFlags: {public: true}}],
      photoId: '9001003'
    });
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({
        appStoriesManager: {getReplyMode: () => ({mode: 'reply'})},
        appMessagesManager: {canSendToPeer: () => true}
      });
    });
    const viewer = await openLocalStories(page);
    await pauseStory(viewer);
    const field = viewer.locator('.input-message-input[contenteditable=true]');
    await field.click();
    await page.keyboard.type('For the first');
    await expect(field).toHaveText('For the first');

    await field.blur();
    await viewer.press('ArrowRight');
    await expect(field).toHaveText('');
    await viewer.press('ArrowLeft');
    await expect(field).toHaveText('For the first');
  });

  test('a reply begun before the story is ready holds it, and it plays once the field is left', async({page}) => {
    await preparePopupSandbox(page, true, {a11y: true});
    await seedLocalStories(page, {
      peer: 'megagroup',
      stories: [{id: 1, pFlags: {public: true}}, {id: 2, pFlags: {public: true}}],
      photoId: '9001003'
    });
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({
        appStoriesManager: {getReplyMode: () => ({mode: 'reply'})},
        appMessagesManager: {canSendToPeer: () => true}
      });
      // * while the viewer is still flying in, sooner than a click would get there
      const observer = new MutationObserver(() => {
        const field = document.querySelector<HTMLElement>('[role="dialog"] .input-message-input[contenteditable="true"]');
        if(!field) return;
        field.focus();
        if(document.activeElement === field) observer.disconnect();
      });
      observer.observe(document.body, {subtree: true, childList: true, attributes: true});
    });
    const viewer = await openLocalStories(page);
    const field = viewer.locator('.input-message-input[contenteditable=true]');
    await expect(field).toBeFocused();
    await page.keyboard.type('Wait');
    await page.waitForTimeout(1500);
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
    await expect(field).toHaveText('Wait');

    await page.keyboard.press('Escape');
    await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  });
});

test.describe('story reactions', () => {
  type StoryOptions = {
    peer: 'channel' | 'megagroup',
    replyMode?: 'none' | 'boost',
    stealth?: boolean,
    reactionArea?: {x: number, y: number, w: number, h: number, radius?: number}
  };

  const AREA_REACTION = createEmojiReaction('🔥');
  const getReactionArea = (viewer: Locator) => viewer.locator('[class*="ViewerStoryMediaAreaReaction"][role="button"]');
  const pressMiddle = (target: Locator) => target.click({force: true});
  const getStrip = (viewer: Locator) => viewer.locator('.btn-menu-reactions-container.is-visible');

  const getSentReactions = (page: Page) => page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    return getMockManagers().calls
    .filter((call: {method: string}) => call.method === 'sendReaction')
    .map((call: {args: any[]}) => call.args[2] ?? null);
  });

  async function openLocalStory(page: Page, options: StoryOptions) {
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
      await expect(getReactionArea(viewer)).toBeVisible();
      return viewer;
    }

    await pauseStory(viewer);
    return viewer;
  }

  test('the first click on the heart dismisses the hint and sends the reaction', async({page}) => {
    const viewer = await openLocalStory(page, {peer: 'channel'});
    await page.evaluate(async() => {
      const {setAppSettingsSilent} = await window.e2eImport('/src/stores/appSettings.ts');
      setAppSettingsSilent('seenTooltips', 'storyReactions', false);
    });
    await viewer.getByRole('button', {name: 'Play', exact: true}).click();
    const hint = page.locator('.tooltip.is-visible');
    await expect(hint).toBeVisible();
    await viewer.getByRole('button', {name: 'Reactions', exact: true}).click();
    await expect(hint).toHaveCount(0);
    await expect.poll(() => getSentReactions(page)).toEqual([{_: 'reactionEmoji', emoticon: '❤'}]);
  });

  test('a right click on the heart opens the whole choice, Escape closes it, a tap puts a heart on', async({page}) => {
    const errors = trackBrowserErrors(page);
    const viewer = await openLocalStory(page, {peer: 'channel'});
    const heart = viewer.getByRole('button', {name: 'Reactions', exact: true});
    await heart.click({button: 'right'});
    await expect(getStrip(viewer)).toBeVisible();
    expect(await getSentReactions(page)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(getStrip(viewer)).toHaveCount(0);
    await expect(viewer).toBeVisible();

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
    const viewer = await openLocalStory(page, {peer: 'channel'});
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
    const viewer = await openLocalStory(page, {peer: 'channel', stealth: true});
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
    const viewer = await openLocalStory(page, {peer: 'megagroup', replyMode: 'boost'});
    await expect(viewer.getByRole('button', {name: /Comments restricted/})).toBeVisible();
    await expect(viewer.getByRole('button', {name: 'Reactions', exact: true})).toBeVisible();
    await expect(viewer.locator('.stories-input')).toHaveCount(0);
  });

  test('the story holds still while the boost popup loads, and plays on when it does not open', async({page}) => {
    const viewer = await openLocalStory(page, {peer: 'megagroup', replyMode: 'boost'});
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

    await expect.poll(() => page.evaluate(() => !!(window as any).boostsStatusAsked)).toBe(true);
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
    await page.evaluate(() => (window as any).answerBoostsStatus());
    await expect(page.getByText('Sorry, you can\'t boost this group or channel.')).toBeVisible();
    await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  });

  test('a popup the boost popup hands over to keeps the story still till it closes too', async({page}) => {
    const viewer = await openLocalStory(page, {peer: 'megagroup', replyMode: 'boost'});
    await page.evaluate(async() => {
      const [{getMockManagers}, {default: rootScope}, {CHANNEL_PEER_ID}] = await Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/lib/rootScope.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts')
      ]);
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
    await expect(page.getByRole('button', {name: 'Boost Group', exact: true})).toHaveCount(0);
    await expect.poll(() => page.evaluate(async() => {
      const {default: PopupElement} = await window.e2eImport('/src/components/popups/indexTsx.tsx');
      return PopupElement.POPUPS.length;
    })).toBe(1);
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(reassign).toHaveCount(0);
    await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  });

  test('a reaction area drawn over the whole story takes no press meant for the header or the caption', async({page}) => {
    const viewer = await openLocalStory(page, {peer: 'channel', reactionArea: {x: 50, y: 50, w: 100, h: 100, radius: 0}});
    await pressMiddle(viewer.getByRole('button', {name: 'Pause', exact: true}));
    await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
    expect(await getSentReactions(page)).toEqual([]);

    await pressMiddle(viewer.locator('[class*="ViewerStoryCaptionTextCell"]'));
    await pressMiddle(viewer.locator('[class*="ViewerStoryHeaderLeft"] .peer-title'));
    await expect(viewer).toHaveCount(0);
    expect(await getSentReactions(page)).toEqual([]);
  });

  test('a reaction area under the caption\'s empty part, clear of its text, still sends its reaction', async({page}) => {
    const viewer = await openLocalStory(page, {peer: 'channel', reactionArea: {x: 50, y: 70, w: 30, h: 17}});
    await pauseStory(viewer);
    await pressMiddle(getReactionArea(viewer));
    await expect.poll(() => getSentReactions(page)).toEqual([AREA_REACTION]);
  });
});

test.describe('story viewers and stealth clock', () => {
  test('the viewers of a story go by the server\'s clock, set right while their list is open', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'storyViewers/expired')).toBeNull();
    const expiredStub = page.getByText('List of viewers isn\'t available after');
    await expect(expiredStub).toBeVisible();

    await setServerTimeOffset(page, -2.5 * 86400);

    await expect(expiredStub).toHaveCount(0);
  });

  test('the stealth mode\'s cooldown goes by the server\'s clock, set right while the popup is open', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'storiesStealthMode/cooldown')).toBeNull();
    const cooldown = page.getByText(/Available in/i);
    await expect(cooldown).toBeVisible();

    await setServerTimeOffset(page, 2 * 3600);

    await expect(cooldown).toHaveCount(0);
    await expect(page.getByText(/enable stealth mode/i)).toBeVisible();
  });
});

test.describe('story views polling', () => {
  // page.clock is installed for a whole context, once
  test.use({freshContext: true});

  async function openOwnStories(page: Page, refuseFirst: boolean) {
    await preparePopupSandbox(page, true);
    await page.clock.install();
    await seedLocalStories(page, {peer: 'self', stories: [{id: 1, caption: ''}, {id: 2, caption: ''}], photoId: '9001003'});
    await page.evaluate(async(refuseFirst) => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      let asked = 0;
      getMockManagers().override({appStoriesManager: {
        getStoriesViews: (): [] => {
          if(++asked === 1 && refuseFirst) throw new Error('STORIES_VIEWS_REFUSED');
          return [];
        }
      }});
    }, refuseFirst);

    const viewer = await openLocalStories(page);
    await pauseStory(viewer);
    return viewer;
  }

  const countAsked = (page: Page) => page.evaluate(() => window.popupSandbox.calls().filter(({manager, method}) => (
    manager === 'appStoriesManager' && method === 'getStoriesViews'
  )).length);

  for(const refuseFirst of [false, true]) {
    test(`the views are asked for every 10 s while the viewer is open, once more after it closes${refuseFirst ? ', the first request refused' : ''}`, async({page}) => {
      const errors = trackBrowserErrors(page);
      const viewer = await openOwnStories(page, refuseFirst);
      await expect.poll(() => countAsked(page)).toBe(1);

      await page.clock.runFor(10_000);
      await expect.poll(() => countAsked(page)).toBe(2);
      await page.clock.runFor(10_000);
      await expect.poll(() => countAsked(page)).toBe(3);

      await page.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      await page.clock.runFor(10_000);
      await expect.poll(() => countAsked(page)).toBe(4);
      await page.clock.runFor(30_000);
      expect(await countAsked(page)).toBe(4);
      expect(errors).toEqual({pageErrors: [], renderErrors: []});
    });
  }
});
