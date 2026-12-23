import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {makeQuietSidebarSlider} from '@/tests/helpers/sidebarSlider';

function setup() {
  const onOpenAfterTimeout = vi.fn();
  const tab = {onOpenAfterTimeout, onOpen: vi.fn(), shown: {resolve: vi.fn()}};
  const historyTabIds: any[] = [];
  const slider = makeQuietSidebarSlider({historyTabIds, tabs: new Map([[1, tab]])});

  return {slider, tab, historyTabIds, onOpenAfterTimeout};
}

describe('SidebarSlider selectTab', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('finishes the opening of a tab that stays', async() => {
    const {slider, tab, onOpenAfterTimeout} = setup();
    await slider.selectTab(1);
    vi.runAllTimers();

    expect(onOpenAfterTimeout).toHaveBeenCalledTimes(1);
    expect(tab.shown.resolve).toHaveBeenCalledTimes(1);
  });

  it('does not finish the opening of a tab closed before the transition ended', async() => {
    const {slider, historyTabIds, onOpenAfterTimeout} = setup();
    await slider.selectTab(1);
    historyTabIds.pop();
    vi.runAllTimers();

    expect(onOpenAfterTimeout).not.toHaveBeenCalled();
  });
});
