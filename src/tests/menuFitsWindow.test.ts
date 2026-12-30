// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const {openBtnMenu} = vi.hoisted(() => ({openBtnMenu: vi.fn()}));

vi.mock('@helpers/contextMenuController', () => ({default: {openBtnMenu, close: vi.fn()}}));
vi.mock('@components/buttonIcon', () => ({default: () => document.createElement('button')}));
vi.mock('@components/buttonMenu', () => ({default: async() => document.createElement('div')}));
vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...(await importOriginal<any>()),
  doubleRaf: async() => {}
}));

import ButtonMenuToggle, {ButtonMenuDirection} from '@components/buttonMenuToggle';
import createContextMenu from '@helpers/dom/createContextMenu';
import {simulateClickEvent} from '@helpers/dom/clickEvent';

const CONTENT_HEIGHT = 5000;
const WINDOW_MARGIN = 16;
const buttons = () => [{icon: 'edit' as const, text: 'Community.Edit' as const, onClick: () => {}}];

function shownHeight(this: HTMLElement) {
  const max = parseFloat(this.style.maxHeight);
  return Number.isNaN(max) ? CONTENT_HEIGHT : Math.min(CONTENT_HEIGHT, max);
}

function mockRect(element: HTMLElement, rect: {top: number, bottom: number, left: number, right: number}) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    ...rect,
    x: rect.left,
    y: rect.top,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
    toJSON: () => rect
  });
}

beforeEach(() => {
  openBtnMenu.mockClear();
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(CONTENT_HEIGHT);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(shownHeight);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(shownHeight);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('a menu taller than the window stays inside it and scrolls', () => {
  const openToggle = async(direction: ButtonMenuDirection, top: number) => {
    const button = ButtonMenuToggle({direction, buttons: buttons()});
    document.body.append(button);
    mockRect(button, {top, bottom: top + 40, left: 100, right: 140});
    simulateClickEvent(button);
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledTimes(1));
    return openBtnMenu.mock.calls[0][0] as HTMLElement;
  };

  it('opened down from a button', async() => {
    const {style} = await openToggle('bottom-right', 16);
    expect(style.overflowY).toBe('auto');
    expect(parseFloat(style.top) + parseFloat(style.maxHeight)).toBe(window.innerHeight - WINDOW_MARGIN);
  });

  it('opened up from a button at the bottom', async() => {
    const {style} = await openToggle('top-right', window.innerHeight - 56);
    expect(style.overflowY).toBe('auto');
    expect(parseFloat(style.bottom) + parseFloat(style.maxHeight)).toBe(window.innerHeight - WINDOW_MARGIN);
  });

  it('opened at the pointer', async() => {
    const target = document.createElement('div');
    document.body.append(target);
    mockRect(document.body, {top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth});
    const {open} = createContextMenu({buttons: buttons(), listenTo: target});
    await open({pageX: 100, pageY: 300} as MouseEvent);

    const menu = openBtnMenu.mock.calls[0][0] as HTMLElement;
    const top = parseFloat(menu.style.top);
    expect(menu.style.overflowY).toBe('auto');
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top + menu.offsetHeight).toBeLessThanOrEqual(window.innerHeight);
  });
});
