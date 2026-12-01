import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import SidebarSlider from '@components/slider';

// A tab that slides in finishes its opening a transition later (`onOpenAfterTimeout`). Left again before that - the
// archive opened and closed at once - what the opening finishes must not run: it would clear the chat list
// the closing has just put back.

function setup() {
  const onOpenAfterTimeout = vi.fn();
  const tab = {onOpenAfterTimeout, onOpen: vi.fn(), shown: {resolve: vi.fn()}};
  const historyTabIds: any[] = [];
  const slider = Object.assign(Object.create(SidebarSlider.prototype), {
    _selectTab: vi.fn(),
    pushNavigationItem: vi.fn(),
    historyTabIds,
    tabs: new Map([[1, tab]])
  }) as SidebarSlider;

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
