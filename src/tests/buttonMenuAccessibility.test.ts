import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  close: vi.fn()
}));

vi.mock('@helpers/contextMenuController', () => ({
  default: {close: mocks.close}
}));
vi.mock('@environment/userAgent', () => ({IS_MOBILE: false}));
vi.mock('@components/avatarNew', () => ({AvatarNew: vi.fn()}));
vi.mock('@components/icon', () => ({
  default: () => document.createElement('span')
}));
vi.mock('@components/putPreloader', () => ({
  putPreloader: () => document.createElement('span')
}));
vi.mock('@components/ripple', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/attachBotIcon', () => ({default: vi.fn()}));
vi.mock('@lib/langPack', () => ({
  _i18n: vi.fn(),
  i18n: () => document.createElement('span')
}));
vi.mock('@components/checkboxField', () => ({
  default: class {
    public input = document.createElement('input');
    public label = document.createElement('span');

    constructor() {
      this.input.type = 'checkbox';
      this.label.append(this.input);
    }

    get checked() {
      return this.input.checked;
    }

    set checked(checked: boolean) {
      this.input.checked = checked;
      this.input.dispatchEvent(new Event('change'));
    }
  }
}));

import {ButtonMenuSync} from '@components/buttonMenu';
import CheckboxField from '@components/checkboxField';
import ListenerSetter from '@helpers/listenerSetter';
import {createSignal} from 'solid-js';
import '@/tests/helpers/a11yLayer';

function pressKey(element: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key});
  element.dispatchEvent(event);
  return event;
}

describe('ButtonMenu separators', () => {
  const tags = (menu: HTMLElement) => [...menu.children].map((child) => child.tagName);

  it('draws none ahead of the first item or past the last, only between items', () => {
    expect(tags(ButtonMenuSync({buttons: [
      {regularText: 'Remove', separator: true, onClick: vi.fn()}
    ]}))).toEqual(['DIV']);
    expect(tags(ButtonMenuSync({buttons: [
      {regularText: 'Edit', separatorDown: true, onClick: vi.fn()}
    ]}))).toEqual(['DIV']);
    expect(tags(ButtonMenuSync({buttons: [
      {regularText: 'Edit', onClick: vi.fn()},
      {regularText: 'Remove', separator: true, onClick: vi.fn()}
    ]}))).toEqual(['DIV', 'HR', 'DIV']);
  });
});

describe('ButtonMenu keyboard accessibility', () => {
  afterEach(() => document.body.replaceChildren());
  beforeEach(() => {
    mocks.close.mockClear();
  });

  it('can enter the items when an opening transition leaves focus on the menu itself', () => {
    const menu = ButtonMenuSync({buttons: [
      {regularText: 'First', onClick: vi.fn()},
      {regularText: 'Last', onClick: vi.fn()}
    ]});
    menu.tabIndex = -1;
    menu.classList.add('active');
    document.body.append(menu);
    menu.focus();
    pressKey(menu, 'ArrowDown');
    expect(document.activeElement).toBe(menu.firstElementChild);
    menu.focus();
    pressKey(menu, 'ArrowUp');
    expect(document.activeElement).toBe(menu.lastElementChild);
  });

  it('reaches a slider entry by the arrows without activating it', () => {
    const onClick = vi.fn();
    const textElement = document.createElement('div');
    const range = document.createElement('input');
    range.type = 'range';
    textElement.append(range);
    const menu = ButtonMenuSync({buttons: [
      {regularText: 'Model', onClick},
      {textElement, onClick: undefined, separator: true}
    ]});
    menu.classList.add('active');
    document.body.append(menu);
    const [item] = menu.querySelectorAll<HTMLElement>('.btn-menu-item');

    item.focus();
    expect(pressKey(item, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(range);

    // its own keys are left to it, and neither Enter nor Space press anything
    expect(pressKey(range, 'ArrowRight').defaultPrevented).toBe(false);
    expect(pressKey(range, 'Enter').defaultPrevented).toBe(false);
    expect(pressKey(range, ' ').defaultPrevented).toBe(false);
    // Home and End set its ends, they do not move to the menu's first or last item
    expect(pressKey(range, 'Home').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(range);
    expect(pressKey(range, 'End').defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(range);
    expect(onClick).not.toHaveBeenCalled();
    expect(mocks.close).not.toHaveBeenCalled();

    pressKey(range, 'ArrowDown');
    expect(document.activeElement).toBe(item);
    pressKey(item, 'ArrowUp');
    expect(document.activeElement).toBe(range);
  });

  it('uses menu semantics and activates action rows with Enter and Space', () => {
    const listenerSetter = new ListenerSetter();
    const onClick = vi.fn();
    const menu = ButtonMenuSync({
      listenerSetter,
      buttons: [{regularText: 'Heading', onClick: undefined}, {regularText: 'Open', onClick}]
    });
    menu.classList.add('active');
    const [heading, item] = menu.querySelectorAll<HTMLElement>('.btn-menu-item');

    expect(menu.getAttribute('role')).toBe('menu');
    expect(heading.getAttribute('role')).toBeNull();
    expect(heading.tabIndex).toBe(-1);
    expect(item.getAttribute('role')).toBe('menuitem');
    expect(item.tabIndex).toBe(0);

    expect(pressKey(item, 'Enter').defaultPrevented).toBe(true);
    expect(pressKey(item, ' ').defaultPrevented).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(mocks.close).toHaveBeenCalledTimes(2);

    listenerSetter.removeAll();
    pressKey(item, 'Enter');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('labels native checkboxes and routes keyboard activation through the existing action', () => {
    const checkboxField = new CheckboxField();
    const onClick = vi.fn();
    const menu = ButtonMenuSync({
      buttons: [{checkboxField, regularText: 'Toggle', onClick}]
    });
    menu.classList.add('active');
    const item = menu.querySelector<HTMLElement>('.btn-menu-item');

    expect(item.getAttribute('role')).toBe('none');
    expect(item.tabIndex).toBe(-1);
    expect(checkboxField.input.tabIndex).toBe(0);
    expect(checkboxField.input.getAttribute('aria-labelledby'))
      .toBe(item.querySelector('.btn-menu-item-text').id);

    expect(pressKey(checkboxField.input, ' ').defaultPrevented).toBe(true);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(checkboxField.checked).toBe(true);
  });

  it('labels native radios and preserves both click and change behavior from the keyboard', () => {
    const firstClick = vi.fn();
    const secondClick = vi.fn();
    const onChange = vi.fn();
    const menu = ButtonMenuSync({
      buttons: [{
        radioGroup: 'quality',
        regularText: 'First',
        onClick: firstClick
      }, {
        radioGroup: 'quality',
        regularText: 'Second',
        onClick: secondClick
      }],
      radioGroups: [{name: 'quality', checked: 0, onChange}]
    });
    menu.classList.add('active');
    const items = menu.querySelectorAll<HTMLElement>('.btn-menu-item');
    const inputs = menu.querySelectorAll<HTMLInputElement>('input');

    expect(inputs[0].type).toBe('radio');
    expect(inputs[0].checked).toBe(true);
    expect(inputs[1].checked).toBe(false);

    expect(items[0].getAttribute('role')).toBe('none');
    expect(items[1].getAttribute('role')).toBe('none');
    expect(items[0].tabIndex).toBe(-1);
    expect(items[1].tabIndex).toBe(-1);
    expect(inputs[0].tabIndex).toBe(0);
    expect(inputs[1].tabIndex).toBe(0);
    expect(inputs[0].getAttribute('aria-labelledby'))
      .toBe(items[0].querySelector('.btn-menu-item-text').id);
    expect(inputs[1].getAttribute('aria-labelledby'))
      .toBe(items[1].querySelector('.btn-menu-item-text').id);

    pressKey(inputs[1], 'Enter');
    expect(firstClick).not.toHaveBeenCalled();
    expect(secondClick).toHaveBeenCalledTimes(1);
    expect(inputs[0].checked).toBe(false);
    expect(inputs[1].checked).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);

    expect(pressKey(inputs[1], 'ArrowLeft').defaultPrevented).toBe(true);
    expect(firstClick).toHaveBeenCalledTimes(1);
    expect(secondClick).toHaveBeenCalledTimes(1);
    expect(inputs[0].checked).toBe(true);
    expect(inputs[1].checked).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});

describe('ButtonMenu choice of one shown by the items', () => {
  afterEach(() => document.body.replaceChildren());

  it('tells which item is chosen, and keeps it up as the choice changes while the menu is', () => {
    const [chosen, setChosen] = createSignal('a');
    const listenerSetter = new ListenerSetter();
    const menu = ButtonMenuSync({
      listenerSetter,
      buttons: ['a', 'b'].map((id) => ({regularText: id, chosen: () => chosen() === id, onClick: vi.fn()}))
    });
    const items = [...menu.querySelectorAll<HTMLElement>('.btn-menu-item')];
    expect(items.map((item) => item.getAttribute('role'))).toEqual(['menuitemradio', 'menuitemradio']);
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false']);

    setChosen('b');
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'true']);

    // * the menu gone, nothing of it is kept up
    listenerSetter.removeAll();
    setChosen('a');
    expect(items.map((item) => item.getAttribute('aria-checked'))).toEqual(['false', 'true']);
  });

  it('an item that is no choice stays a menuitem with no checked state', () => {
    const menu = ButtonMenuSync({buttons: [{regularText: 'Edit', onClick: vi.fn()}]});
    const item = menu.querySelector<HTMLElement>('.btn-menu-item');
    expect(item.getAttribute('role')).toBe('menuitem');
    expect(item.hasAttribute('aria-checked')).toBe(false);
  });
});
