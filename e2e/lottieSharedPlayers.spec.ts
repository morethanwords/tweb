import {test, expect, type Page} from '@playwright/test';
import type {CancellablePromise} from '../src/helpers/cancellablePromise';
import makeAnimatedCustomEmoji from '../src/tests/mocks/customEmojiDocument';
import {
  lottieAsset,
  nonBackgroundFraction,
  openLottiePage,
  recordUnhandledRejections,
  SCREENSHOT_HOST_Z_INDEX,
  unhandledRejections
} from './lottie.helpers';
import {WITHOUT_TELEGRAM} from './siteWorkers.helpers';

/*
 * An animated custom emoji of one name and size is played by one player wherever a renderer draws it on its canvas: the
 * renderers take its frames. Whatever is drawn on a player's own canvas, in its own place - the Stars of the reactions
 * picker, a sticker set's preview cell - has a player of its own: a player's canvases stand where it was made, so
 * another place handed the same player is left empty, and a renderer taking its frames stops its canvas. Nor does a
 * player of its own draw the frames a renderer's player kept: the renderer closes the last of them as it lets go.
 *
 * Every place here is a box of its own on a white page; a place shows its emoji when the box has pixels of something
 * else, and plays it when the box changes between two moments.
 */

test.use({viewport: {width: 480, height: 480}, ...WITHOUT_TELEGRAM});

const SIZE = 32;
const STICKER = lottieAsset('Cake.json');
// * by when a player has drawn every frame of its animation once
const ONE_LOOP = 1000 * (STICKER.animation.op - STICKER.animation.ip) / STICKER.animation.fr;
const PLAYS_TIMEOUT = 10_000;
// * a renderer lets go of a player a second after its last emoji went, so that a text drawn anew can take it over
const RELEASED_AFTER = 1500;
const BACKGROUND = {r: 255, g: 255, b: 255};
const EMOJI = makeAnimatedCustomEmoji('e2e-shared-emoji', {w: 512, h: 512});

// * 'page': a renderer whose emoji stand in the page (the reactions picker's); 'editor': one that draws the emoji of an
// * editor, which are placeholders in it; 'cell': a sticker set's preview cell
type PlaceKind = 'page' | 'editor' | 'cell';
type Drawn = 'stars' | 'emoji';
// * when a place goes as its player loads: as the player is asked for, its file still on the way, or once it is made
type LoadMoment = 'asked' | 'made';
// * when its emoji load: at once; when `loadDeferred` says, as a lazy load queue keeps them till they come near the
// * screen; or in the renderer's own queue, as the emoji panel leaves them to it
type LoadTurn = 'now' | 'deferred' | 'renderer';
type SharedPlayersHarness = {
  place: (id: string, kind: PlaceKind) => void,
  draw: (id: string, what: Drawn, turn?: LoadTurn) => Promise<void>,
  loadDeferred: () => void,
  remove: (id: string) => void,
  removeAsPlayerLoads: (id: string, moment: LoadMoment, held?: boolean) => void,
  // * the emoji's documents come only at `letDocumentsGo`
  holdDocuments: () => void,
  letDocumentsGo: () => void,
  letHeldPlayerGo: () => void,
  clearDrawn: (id: string) => void,
  putBack: (id: string, turn?: LoadTurn) => Promise<void>,
  // * an emoji out of sight waits in the renderer's own queue, as those of the emoji panel's other categories do
  waitOutOfSight: () => void,
  countPlayers: () => number,
  countCanvases: (id: string) => number,
  settle: () => void,
  sweep: () => void
};

declare global {
  interface Window {
    sharedPlayersHarness: SharedPlayersHarness
  }
}

/** Whether the place shows something and it moves, in a few moments */
async function plays(page: Page, id: string) {
  const box = page.locator('#' + id);
  const shots: Buffer[] = [];
  for(let i = 0; i < 5; ++i) {
    if(i) await page.waitForTimeout(120);
    shots.push(await box.screenshot());
  }

  const shows = shots.some((shot) => nonBackgroundFraction(shot, BACKGROUND, 60) > 0.02);
  const moves = shots.some((shot, i) => i > 0 && !shot.equals(shots[i - 1]));
  return shows && moves;
}

const expectPlays = (page: Page, id: string, message: string) => {
  return expect.poll(() => plays(page, id), {message, timeout: PLAYS_TIMEOUT}).toBe(true);
};

const harness = <T extends keyof SharedPlayersHarness>(page: Page, method: T, ...args: Parameters<SharedPlayersHarness[T]>) => {
  return page.evaluate(({method, args}) => (window.sharedPlayersHarness[method] as (...args: any[]) => any)(...args), {method, args});
};

/** Draws in the places one after another, each once the one before has had its moment to load */
async function drawInTurn(page: Page, ids: string[], what: Drawn) {
  for(const id of ids) {
    await harness(page, 'draw', id, what);
    await page.waitForTimeout(500);
  }

  await harness(page, 'settle');
}

const expectGone = (page: Page, id: string) => {
  return expect.poll(() => page.evaluate((id) => !document.getElementById(id), id), {message: `the place '${id}' is gone`}).toBe(true);
};

/** The place goes as the player of what it draws loads, at that moment; `held`: the player reaches it only later */
async function removeWhileItLoads(page: Page, kind: PlaceKind, what: Drawn, moment: LoadMoment, held?: boolean) {
  await harness(page, 'place', 'first', kind);
  await harness(page, 'removeAsPlayerLoads', 'first', moment, held);
  await page.evaluate((what) => {
    void window.sharedPlayersHarness.draw('first', what);
  }, what);
  await expectGone(page, 'first');
}

/** Places of these kinds, drawn in this order, each playing */
async function placeAndPlay(page: Page, places: [id: string, kind: PlaceKind][], what: Drawn) {
  for(const [id, kind] of places) {
    await harness(page, 'place', id, kind);
  }

  await drawInTurn(page, places.map(([id]) => id), what);
  for(const [id, kind] of places) {
    await expectPlays(page, id, `the place '${id}' (${kind})`);
  }
}

async function setUp(page: Page, url: string) {
  await recordUnhandledRejections(page);
  await openLottiePage(page, url);

  await page.evaluate(async({size, stickerUrl, doc, zIndex, background}) => {
    const w = window as any;
    const {CustomEmojiRendererElement} = await w.e2eImport('/src/lib/customEmoji/renderer.ts');
    const {PAID_REACTION_EMOJI_DOCID} = await w.e2eImport('/src/lib/customEmoji/constants.ts');
    const {getMiddleware} = await w.e2eImport('/src/helpers/middleware.ts');
    const {default: rootScope} = await w.e2eImport('/src/lib/rootScope.ts');
    const {default: animationIntersector} = await w.e2eImport('/src/components/animationIntersector.ts');
    const {default: idleController} = await w.e2eImport('/src/helpers/idleController.ts');
    const {default: wrapSticker} = await w.e2eImport('/src/components/wrappers/sticker.ts');
    const {default: wrapRichText} = await w.e2eImport('/src/lib/richTextProcessor/wrapRichText.ts');
    const {getMessageEntityForEmojiWithDocId} = await w.e2eImport('/src/lib/richTextProcessor/getMessageEntityFromDocIdOrEmoji.ts');
    const {PAID_PLAIN_EMOJI} = await w.e2eImport('/src/components/sidebarRight/tabs/chatReactionsState.ts');
    const {appendEmoji} = await w.e2eImport('/src/components/emoticonsDropdown/tabs/emoji.ts');
    const {default: appDownloadManager} = await w.e2eImport('/src/lib/appDownloadManager.ts');

    // * a page nobody moved the mouse over is idle, and nothing plays there
    idleController.isIdle = false;

    // * the emoji's file is the app's own
    appDownloadManager.downloadMedia = () => fetch(stickerUrl).then((response) => response.blob());
    const {default: deferredPromise} = await w.e2eImport('/src/helpers/cancellablePromise.ts');
    let documentsHeld: CancellablePromise<void>;
    const getDocuments = async(docIds: DocId[]) => {
      await documentsHeld;
      return docIds.map((docId) => docId === doc.id ? doc : undefined);
    };
    const appEmojiManager = {getCachedCustomEmojiDocuments: getDocuments, getCustomEmojiDocuments: getDocuments};
    const managers = rootScope.managers;
    rootScope.managers = new Proxy(managers, {
      get: (target, key) => key === 'appEmojiManager' ? appEmojiManager : target[key]
    });

    const places = new Map<string, {host: HTMLElement, kind: PlaceKind, renderer?: any, middlewareHelper: any}>();
    const deferredLoads: VoidFunction[] = [];
    const lazyLoadQueues: {[turn in LoadTurn]: any} = {
      now: false,
      deferred: {push: ({load}: {load: VoidFunction}) => deferredLoads.push(load)},
      renderer: undefined
    };
    let heldPlayer: CancellablePromise<void>;
    const sharedPlayersHarness: SharedPlayersHarness = {
      place: (id, kind) => {
        const host = document.createElement('div');
        host.id = id;
        host.style.cssText = `position:fixed;left:8px;top:${8 + places.size * 64}px;width:${size * 2}px;height:${size + 16}px;` +
          `padding:8px;box-sizing:border-box;background:rgb(${background.r},${background.g},${background.b});z-index:${zIndex};`;
        document.body.append(host);
        const middlewareHelper = getMiddleware();
        const renderer = kind !== 'cell' && CustomEmojiRendererElement.create({
          animationGroup: 'EMOJI',
          customEmojiSize: {width: size, height: size},
          isSelectable: kind === 'editor',
          middleware: middlewareHelper.get()
        });
        if(renderer) host.append(renderer);
        places.set(id, {host, kind, middlewareHelper, renderer});
      },
      draw: async(id, what, turn = 'now') => {
        const {host, kind, renderer, middlewareHelper} = places.get(id);
        if(kind === 'cell') {
          const cell = document.createElement('div');
          cell.style.cssText = `width:${size}px;height:${size}px;position:relative;`;
          host.append(cell);
          // * as the chat draws a preview of a set of emoji
          await wrapSticker({
            doc,
            div: cell,
            middleware: middlewareHelper.get(),
            group: 'EMOJI',
            width: size,
            height: size,
            play: true,
            loop: true,
            isCustomEmoji: true
          });
          return;
        }

        const docId = what === 'stars' ? PAID_REACTION_EMOJI_DOCID : doc.id;
        const customEmojis = new Map();
        if(kind === 'editor') {
          // * as an editor holds its emoji (the reactions field's): placeholders in its text
          host.append(wrapRichText(PAID_PLAIN_EMOJI, {
            entities: [getMessageEntityForEmojiWithDocId({docId, emoji: PAID_PLAIN_EMOJI})],
            wrappingDraft: true,
            customEmojis
          }));
          host.querySelectorAll<HTMLElement>('.custom-emoji-placeholder').forEach((placeholder) => {
            placeholder.style.cssText = `width:${size}px;height:${size}px;`;
          });
        } else {
          // * as the emoji picker shows one
          const span = appendEmoji({docId, emoji: ''});
          host.append(span);
          customEmojis.set(docId, new Set([span.firstElementChild]));
        }

        await renderer.add({addCustomEmojis: customEmojis, lazyLoadQueue: lazyLoadQueues[turn]});
      },
      loadDeferred: () => deferredLoads.splice(0).forEach((load) => load()),
      // * a place its owner is done with: out of the page, and let go
      remove: (id) => {
        const {host, middlewareHelper} = places.get(id);
        host.remove();
        middlewareHelper.destroy();
        places.delete(id);
      },
      // * `held`: the player reaches the place's renderer only at `letHeldPlayerGo`, as when its thumbnail is slow to come
      removeAsPlayerLoads: (id, moment, held) => {
        const {lottieLoader} = w;
        const loadAnimationWorker = lottieLoader.loadAnimationWorker;
        lottieLoader.loadAnimationWorker = async(...args: any[]) => {
          lottieLoader.loadAnimationWorker = loadAnimationWorker;
          if(moment === 'asked') sharedPlayersHarness.remove(id);
          const player = await loadAnimationWorker.apply(lottieLoader, args);
          if(moment === 'made') sharedPlayersHarness.remove(id);
          if(held) await (heldPlayer = deferredPromise());
          return player;
        };
      },
      letHeldPlayerGo: () => heldPlayer.resolve(),
      holdDocuments: () => {
        documentsHeld = deferredPromise();
      },
      letDocumentsGo: () => {
        documentsHeld.resolve();
        documentsHeld = undefined;
      },
      // * the text the emoji stood in is drawn anew without them
      clearDrawn: (id) => {
        places.get(id).host.querySelectorAll<any>('custom-emoji-element').forEach((element) => element.clear());
      },
      // * as an emoji panel's category coming back into view puts its emoji back: each is let go, keeping what it
      // * shows, and drawn again
      putBack: async(id, turn = 'now') => {
        const {renderer} = places.get(id);
        const customEmojis = new Map();
        renderer.customEmojis.forEach((elements: Set<any>, docId: DocId) => {
          customEmojis.set(docId, new Set(elements));
          elements.forEach((element) => element.clear(false));
        });
        await renderer.add({addCustomEmojis: customEmojis, lazyLoadQueue: lazyLoadQueues[turn]});
      },
      waitOutOfSight: () => {
        const div = document.createElement('div');
        div.style.cssText = `position:fixed;left:0;top:-${size * 100}px;width:${size}px;height:${size}px;`;
        document.body.append(div);
        CustomEmojiRendererElement.globalLazyLoadQueue.push({div, load: () => Promise.resolve()});
      },
      countPlayers: () => Object.keys(w.lottieLoader.players).length,
      countCanvases: (id) => places.get(id).host.querySelectorAll('custom-emoji-element canvas').length,
      // * an editor's canvas takes its box's size once it knows its pixels (its next layout does that)
      settle: () => {
        places.forEach(({renderer, kind}) => kind === 'editor' && renderer.setDimensionsFromRect());
      },
      // * what the app does when the window gets the focus back or a popup closes
      sweep: () => animationIntersector.checkAnimations2(false)
    };
    window.sharedPlayersHarness = sharedPlayersHarness;
  }, {size: SIZE, stickerUrl: STICKER.url, doc: EMOJI, zIndex: SCREENSHOT_HOST_Z_INDEX, background: BACKGROUND});
}

const PAIRS: {kind: PlaceKind, what: Drawn, title: string}[] = [
  {kind: 'page', what: 'stars', title: 'the Stars of the reactions standing in the page'},
  {kind: 'editor', what: 'stars', title: 'the Stars of the reactions drawn by editors'},
  {kind: 'editor', what: 'emoji', title: 'a custom emoji drawn by editors'},
  {kind: 'cell', what: 'emoji', title: 'a sticker set preview of custom emoji'}
];

// * Chromium draws on canvases handed over to a worker; Safari and Firefox draw every frame in the page
for(const {mode, url} of [{mode: 'drawn off the page', url: '/'}, {mode: 'drawn in the page', url: '/?noOffscreenCanvas=1'}]) {
  test.describe(mode, () => {
    test.beforeEach(({page}) => setUp(page, url));

    for(const {kind, what, title} of PAIRS) {
      test(`${title}: two places of one size both play it, and one plays on when the other goes`, async({page}) => {
        await placeAndPlay(page, [['first', kind], ['second', kind]], what);

        await harness(page, 'remove', 'first');
        await harness(page, 'sweep');
        await expectPlays(page, 'second', 'the second place once the first is gone');
      });
    }

    for(const {kind, what, title} of PAIRS.filter(({kind}) => kind !== 'cell')) {
      test(`${title}: a place that goes while they load leaves no error behind`, async({page}) => {
        await page.evaluate(() => (window as any).unhandledRejections.length = 0);
        await removeWhileItLoads(page, kind, what, 'asked');

        await page.waitForTimeout(500);
        expect(await unhandledRejections(page)).toEqual([]);
      });

      test(`${title}: a place that goes once their player is made leaves no player behind`, async({page}) => {
        const before = await harness(page, 'countPlayers');
        await removeWhileItLoads(page, kind, what, 'made');

        await page.waitForTimeout(RELEASED_AFTER);
        expect(await harness(page, 'countPlayers'), 'the players playing').toBe(before);
      });
    }

    for(const {kind, what, title} of PAIRS.filter(({kind}) => kind === 'editor')) {
      test(`${title}: an editor that went while their player was on its way leaves it to another that drew them since`, async({page}) => {
        await removeWhileItLoads(page, kind, what, 'made', true);
        await harness(page, 'place', 'second', kind);
        // * by when the first editor's emoji have let their player go
        await page.waitForTimeout(RELEASED_AFTER);

        await drawInTurn(page, ['second'], what);
        await expectPlays(page, 'second', 'the second editor');
        await harness(page, 'letHeldPlayerGo');
        await page.waitForTimeout(500);
        await expectPlays(page, 'second', 'the second editor once the player reached the first one');
      });
    }

    test('the Stars of the reactions standing in the page, let go before their turn to load, are given nothing', async({page}) => {
      const before = await harness(page, 'countPlayers');
      await harness(page, 'place', 'first', 'page');
      await harness(page, 'draw', 'first', 'stars', 'deferred');
      await harness(page, 'clearDrawn', 'first');
      await harness(page, 'loadDeferred');

      await page.waitForTimeout(1000);
      expect(await harness(page, 'countCanvases', 'first'), 'their canvases').toBe(0);
      expect(await harness(page, 'countPlayers'), 'the players playing').toBe(before);
    });

    const PUT_BACK: {meanwhile: boolean, turn: LoadTurn, title: string}[] = [
      {meanwhile: false, turn: 'now', title: 'once drawn'},
      {meanwhile: true, turn: 'now', title: 'while their document is looked up'},
      {meanwhile: true, turn: 'renderer', title: 'while their document is looked up, in the renderer\'s own queue behind emoji out of sight'}
    ];
    for(const {meanwhile, turn, title} of PUT_BACK) {
      test(`the Stars of the reactions standing in the page, put back as they were ${title}: one canvas and one player each`, async({page}) => {
        const before = await harness(page, 'countPlayers');
        if(meanwhile) {
          if(turn === 'renderer') await harness(page, 'waitOutOfSight');
          await harness(page, 'place', 'first', 'page');
          await harness(page, 'holdDocuments');
          await page.evaluate((turn) => {
            const {sharedPlayersHarness: harness} = window;
            void harness.draw('first', 'stars', turn);
            void harness.putBack('first', turn);
            harness.letDocumentsGo();
          }, turn);
        } else {
          await placeAndPlay(page, [['first', 'page']], 'stars');
          await harness(page, 'putBack', 'first');
        }

        await page.waitForTimeout(500);
        await expectPlays(page, 'first', 'the Stars put back');
        expect(await harness(page, 'countCanvases', 'first'), 'their canvases').toBe(1);
        expect(await harness(page, 'countPlayers'), 'the players playing').toBe(before + 1);
      });
    }

    for(const cellFirst of [true, false]) {
      test(`a sticker set preview plays beside an editor that draws the same emoji at its size, and on once it goes (${cellFirst ? 'the preview first' : 'the editor first'})`, async({page}) => {
        const places: [string, PlaceKind][] = [['cell', 'cell'], ['editor', 'editor']];
        await placeAndPlay(page, cellFirst ? places : places.reverse(), 'emoji');

        // * and goes on playing it through, the frames the editor's player drew among them
        await harness(page, 'remove', 'editor');
        await page.waitForTimeout(RELEASED_AFTER);
        await harness(page, 'sweep');
        await page.waitForTimeout(ONE_LOOP);
        await expectPlays(page, 'cell', 'the preview once the editor is gone');
      });
    }
  });
}
