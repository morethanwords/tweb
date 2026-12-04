import {describe, expect, it, vi} from 'vitest';

const {openBtnMenu, frames} = vi.hoisted(() => ({
  openBtnMenu: vi.fn(),
  frames: [] as (() => void)[]
}));

vi.mock('@helpers/contextMenuController', () => ({default: {openBtnMenu, close: vi.fn()}}));
vi.mock('@components/buttonIcon', () => ({
  default: () => document.createElement('button')
}));
vi.mock('@components/buttonMenu', () => ({
  default: async() => document.createElement('div')
}));
// every open waits here for the frames until the test lets it go
vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...(await importOriginal<any>()),
  doubleRaf: () => new Promise<void>((resolve) => frames.push(resolve))
}));

import ButtonMenuToggle from '@components/buttonMenuToggle';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';

describe('ButtonMenuToggle', () => {
  it('does not open the menu a second click has replaced', async() => {
    const button = ButtonMenuToggle({direction: 'bottom-left', buttons: [{icon: 'edit', text: 'Community.Edit', onClick: () => {}}]});
    document.body.append(button);

    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(2));

    frames.forEach((release) => release());
    await pause(20);

    expect(openBtnMenu).toHaveBeenCalledTimes(1);
    for(const [menu] of openBtnMenu.mock.calls) {
      expect((menu as HTMLElement).isConnected).toBe(true);
    }
  });

  it('asks whether it may open a menu reopened while it closes, as one opened anew', async() => {
    openBtnMenu.mockClear();
    frames.length = 0;
    let canOpen = true;
    const button = ButtonMenuToggle({
      direction: 'bottom-left',
      buttons: [{icon: 'edit', text: 'Community.Edit', onClick: () => {}}],
      canOpen: () => canOpen
    });
    document.body.append(button);

    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    frames[0]();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(1));

    // * closed: the menu stays a moment, for its way out
    const [[menu, onClose]] = openBtnMenu.mock.calls as [HTMLElement, () => void][];
    onClose();
    canOpen = false;
    simulateClickEvent(button);
    await pause(20);

    expect(openBtnMenu).toHaveBeenCalledTimes(1);
    expect(frames.length).toBe(1);
    menu.remove();
  });
});
