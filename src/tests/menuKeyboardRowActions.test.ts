import {afterEach, describe, expect, test, vi} from 'vitest';
import '@/tests/helpers/a11yLayer';
import {getEnabledMenuItems, handleMenuKeyDown} from '@helpers/dom/menuKeyboard';

/*
 * A menu row may hold more than one action, as the in-app browser's "A 100% A" holds a smaller and a bigger: the arrow
 * keys go through each of them, and Enter presses the one it is on, not the row around it.
 */

function makeMenu() {
  const menu = document.createElement('div');
  menu.className = 'btn-menu';
  menu.innerHTML = `
    <div class="btn-menu-item" role="menuitem" tabindex="0">Search</div>
    <span class="btn-menu-item zoom">
      <button role="menuitem" aria-label="Zoom Out">A</button>
      <span>100%</span>
      <button role="menuitem" aria-label="Zoom In">A</button>
    </span>
    <div class="btn-menu-item" role="menuitem" tabindex="0">Download</div>
  `;
  menu.addEventListener('keydown', (e) => handleMenuKeyDown(e, menu));
  document.body.append(menu);
  return menu;
}

const press = (element: HTMLElement, key: string) => {
  element.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
};

describe('a menu row of several actions', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  test('offers each of its actions to the arrow keys, in order, and not itself', () => {
    const menu = makeMenu();
    const items = getEnabledMenuItems(menu);
    expect(items.map((item) => item.getAttribute('aria-label') || item.textContent)).toEqual(['Search', 'Zoom Out', 'Zoom In', 'Download']);

    items[0].focus();
    press(items[0], 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    press(items[1], 'ArrowDown');
    expect(document.activeElement).toBe(items[2]);
  });

  test('presses the action Enter is on, not the row', () => {
    const menu = makeMenu();
    const [, smaller, bigger] = getEnabledMenuItems(menu);
    const row = menu.querySelector<HTMLElement>('.zoom');
    const pressed = vi.fn();
    smaller.addEventListener('click', () => pressed('smaller'));
    bigger.addEventListener('click', () => pressed('bigger'));
    row.addEventListener('click', (e) => e.target === row && pressed('row'));

    bigger.focus();
    press(bigger, 'Enter');
    expect(pressed.mock.calls).toEqual([['bigger']]);
  });
});
