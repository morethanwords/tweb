import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import closeInsideBefore from '@components/sidebarLeft/closeInsideBefore';
import {setAccountSwitchingTo, setCurrentAccount} from '@lib/accounts/getCurrentAccount';

// * A menu action of the left column (Contacts, Archived Chats, New Group, the chat folders...) closed the tabs open
// * there by force, and a tab with unsaved changes lost them without the question the back arrow asks
describe('a menu action of the left column with a tab open', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setCurrentAccount(1);
    setAccountSwitchingTo(undefined);
  });
  afterEach(() => vi.useRealTimers());

  // * a tab whose close asks first: what it answers is the user's
  function inside(answer: (asked: number) => boolean | Promise<boolean>) {
    const sidebar = {
      asked: 0,
      hasTabsInNavigation: () => true,
      closeEverythingInsideNaturally: async() => answer(++sidebar.asked)
    };
    return sidebar;
  }

  it.each([
    ['the tab is kept: the action is dropped', () => false],
    ['the tab has gone to another account while it asked: the action is dropped', () => {
      setAccountSwitchingTo(2);
      return true;
    }]
  ])('%s', async(_, answer) => {
    const action = vi.fn();
    const sidebar = inside(answer);
    const ran = closeInsideBefore(sidebar, action);
    await vi.advanceTimersByTimeAsync(1000);

    expect(sidebar.asked).toBe(1);
    expect(await ran).toBe(false);
    expect(action).not.toHaveBeenCalled();
  });

  it('runs the action once the tab is closed and its animation is over', async() => {
    const action = vi.fn();
    const ran = closeInsideBefore(inside(() => true), action);
    await vi.advanceTimersByTimeAsync(199);
    expect(action).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(action).toHaveBeenCalledTimes(1);
    expect(await ran).toBe(true);
  });

  it('takes no other action while the tab still asks, or saves what it was asked to', async() => {
    const answer = deferredPromise<boolean>();
    const first = vi.fn(), second = vi.fn();
    const sidebar = inside(() => answer);
    const ranFirst = closeInsideBefore(sidebar, first);
    const ranSecond = closeInsideBefore(sidebar, second);
    expect(await ranSecond).toBe(false);

    answer.resolve(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ranFirst).toBe(true);
    expect(sidebar.asked).toBe(1);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('takes the next account\'s actions while a close of the account left still waits', async() => {
    const answer = deferredPromise<boolean>();
    const first = vi.fn(), second = vi.fn();
    const ranFirst = closeInsideBefore(inside(() => answer), first);

    setAccountSwitchingTo(2);
    setCurrentAccount(2);
    setAccountSwitchingTo(undefined);
    const ranSecond = closeInsideBefore(inside(() => true), second);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ranSecond).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);

    answer.resolve(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await ranFirst).toBe(false);
    expect(first).not.toHaveBeenCalled();
  });
});
