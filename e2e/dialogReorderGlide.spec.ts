import {expect, Page, test} from '@playwright/test';
import {openChatList} from './chatList.helpers';

/*
 * Needs a signed-in account. Nothing is sent: the list is handed the index a new message would give the chat. Skips without an authorized preview rather than reporting a pass it never made:
 *
 *   bash scripts/start-preview.sh --detach    # prints the URL, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm exec playwright test e2e/dialogReorderGlide.spec.ts
 */

const ROWS_ABOVE = 2;

type Glide = {
  from: number,
  to: number,
  afterUpdates: number,
  frames: {top: number, time: number}[],
  animatingAbove: number,
  animatingPassed: boolean
};

/**
 * Takes a chat whose row is out of the rendered window up under the first rows, through as many
 * updates of its dialog in a row, and follows the row it lands on until it is still
 */
function moveChatUp(page: Page, updates: number): Promise<Glide | null> {
  return page.evaluate(async({updates, ROWS_ABOVE}) => {
    const sortedList = (window as any).appDialogsManager.xd.sortedList;
    const items: any[] = sortedList.getSortedItems();
    const rowOf = (item: any): HTMLElement => item.value.type === 'dialog' ? item.value.value.dom.listEl : undefined;

    const above = items.slice(0, ROWS_ABOVE).map(rowOf);
    const passed = rowOf(items[ROWS_ABOVE]);
    const mover = items.find((item, idx) => idx > ROWS_ABOVE && rowOf(item) && !rowOf(item).isConnected);
    if(!mover || !passed?.isConnected || above.some((row) => !row?.isConnected)) {
      return null;
    }

    const index = items[ROWS_ABOVE].index + 1;
    if(index >= items[ROWS_ABOVE - 1].index) {
      return null;
    }

    const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    await nextFrame();

    const drawnTop = (row: HTMLElement) => parseFloat(row.style.top) + new DOMMatrix(getComputedStyle(row).transform).m42;
    const from = drawnTop(passed);
    const getIndexForKey = sortedList.getIndexForKey;
    sortedList.getIndexForKey = (key: any) => key === mover.id ? index : getIndexForKey.call(sortedList, key);
    try {
      await Promise.all(Array.from({length: updates}, () => sortedList.update(mover.id)));
      const updatedAt = performance.now();
      const afterUpdates = drawnTop(passed);
      const animatingAbove = above.filter((row) => row.style.getPropertyValue('--background')).length;
      const animatingPassed = !!passed.style.getPropertyValue('--background');

      const frames: Glide['frames'] = [];
      for(let i = 0; i < 40; ++i) {
        await nextFrame();
        frames.push({top: drawnTop(passed), time: performance.now() - updatedAt});
      }

      return {
        from,
        to: from + rowOf(mover).offsetHeight,
        afterUpdates,
        frames,
        animatingAbove,
        animatingPassed
      };
    } finally {
      sortedList.getIndexForKey = getIndexForKey;
      await sortedList.update(mover.id);
      for(let i = 0; i < 20; ++i) await nextFrame();
    }
  }, {updates, ROWS_ABOVE});
}

test.describe('a chat taken up the chat list', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  test.beforeEach(async({page}) => {
    await openChatList(page, {minRows: ROWS_ABOVE + 1});
    test.skip(
      !await page.evaluate(() => document.body.classList.contains('animation-level-2')),
      'motion is off in this client'
    );
  });

  test('glides there, and an update that moves nothing does not cut the glide short', async({page}) => {
    const glide = await moveChatUp(page, 3);
    test.skip(!glide, 'no chat out of the rendered window under the first rows, in this account');

    const {from, to, afterUpdates, frames} = glide;
    expect(to).toBeGreaterThan(from);
    expect(afterUpdates).toBe(from);

    let previous = from;
    for(const {top, time} of frames) {
      expect(top).toBeGreaterThanOrEqual(previous);
      expect(top).toBeLessThanOrEqual(to);
      if(time < 80) {
        expect(top).toBeLessThan(to);
      }

      previous = top;
    }

    expect(frames[frames.length - 1].top).toBe(to);
  });

  test('only the rows that move animate', async({page}) => {
    const glide = await moveChatUp(page, 1);
    test.skip(!glide, 'no chat out of the rendered window under the first rows, in this account');

    expect(glide.animatingPassed).toBe(true);
    expect(glide.animatingAbove).toBe(0);
  });
});
