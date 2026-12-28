// @vitest-environment ./src/tests/domEnv.ts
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

    const [[menu, onClose]] = openBtnMenu.mock.calls as [HTMLElement, () => void][];
    onClose();
    canOpen = false;
    simulateClickEvent(button);
    await pause(20);

    expect(openBtnMenu).toHaveBeenCalledTimes(1);
    expect(frames.length).toBe(1);
    menu.remove();
  });

  const openAndClose = async(button: HTMLElement) => {
    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    frames.shift()!();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(1));
    const [[menu, onClose]] = openBtnMenu.mock.calls as [HTMLElement, () => void][];
    onClose();
    return menu;
  };

  it('shows a menu reopened while it closes again as it stood while its items are the same', async() => {
    openBtnMenu.mockClear();
    frames.length = 0;
    const button = ButtonMenuToggle({direction: 'bottom-left', buttons: [{icon: 'edit', text: 'Community.Edit', onClick: () => {}}]});
    document.body.append(button);
    const menu = await openAndClose(button);

    simulateClickEvent(button);
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(2));
    expect(openBtnMenu.mock.calls[1][0]).toBe(menu);
    expect(frames.length).toBe(0);
    menu.remove();
  });

  it('makes a menu reopened while it closes anew when its items are others by then, letting go of the one it showed', async() => {
    openBtnMenu.mockClear();
    frames.length = 0;
    let shown = true;
    const button = ButtonMenuToggle({
      direction: 'bottom-left',
      buttons: [
        {icon: 'edit', text: 'Community.Edit', onClick: () => {}, verify: () => shown},
        {icon: 'delete', text: 'Delete', onClick: () => {}}
      ]
    });
    document.body.append(button);
    const menu = await openAndClose(button);

    shown = false;
    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    expect(menu.isConnected).toBe(false);
    frames.shift()!();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(2));
    expect(openBtnMenu.mock.calls[1][0]).not.toBe(menu);
    (openBtnMenu.mock.calls[1][0] as HTMLElement).remove();
  });

  it('lets go of the items a menu showed, though onOpenBefore has put others in their place since', async() => {
    openBtnMenu.mockClear();
    frames.length = 0;
    const shownItem = {icon: 'edit', text: 'Community.Edit', onClick: () => {}, dispose: vi.fn()} as any;
    const buttons = [shownItem];
    const button = ButtonMenuToggle({
      direction: 'bottom-left',
      buttons,
      onOpenBefore: async() => {
        if(openBtnMenu.mock.calls.length) buttons.splice(0, 1, {icon: 'edit', text: 'Community.Edit', onClick: () => {}});
      }
    });
    document.body.append(button);
    await openAndClose(button);

    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    expect(shownItem.dispose).toHaveBeenCalledTimes(1);
    frames.shift()!();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(2));
    (openBtnMenu.mock.calls[1][0] as HTMLElement).remove();
  });

  it('leaves a piece kept for the next opening with nothing of the menu it was in', async() => {
    openBtnMenu.mockClear();
    frames.length = 0;
    const badge = document.createElement('span');
    const button = ButtonMenuToggle({
      direction: 'bottom-left',
      buttons: [{icon: 'edit', text: 'Community.Edit', onClick: () => {}}],
      onOpen: (_, menu) => menu.append(document.createElement('div'), badge)
    });
    document.body.append(button);

    simulateClickEvent(button);
    await vi.waitFor(() => expect(frames.length).toBe(1));
    frames[0]();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(1));
    expect(badge.parentElement).toBeTruthy();

    const [[, onClose]] = openBtnMenu.mock.calls as [HTMLElement, () => void][];
    onClose();
    await vi.waitFor(() => expect(badge.parentElement).toBeNull());
  });
});
