// @vitest-environment ./src/tests/domEnv.ts
import Modes from '@config/modes';
import contextMenuController from '@helpers/contextMenuController';
import openTestMenu from '@/tests/helpers/openTestMenu';

vi.mock('@environment/touchSupport', () => ({default: false}));

describe('a menu opened from the keyboard', () => {
  let frames: FrameRequestCallback[];
  let prevA11y: boolean;
  const runFrame = () => frames.splice(0).forEach((callback) => callback(0));

  beforeEach(() => {
    prevA11y = Modes.a11y;
    Modes.a11y = true;
    frames = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
  });

  afterEach(() => {
    contextMenuController.close();
    Modes.a11y = prevA11y;
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  test('takes the focus once it is visible, however many frames its opening takes; the arrows move in it', () => {
    const trigger = document.createElement('button');
    const menu = document.createElement('div');
    menu.classList.add('btn-menu');
    const items = ['Auto-Detect', 'English'].map((text) => {
      const item = document.createElement('div');
      item.classList.add('btn-menu-item');
      item.setAttribute('role', 'menuitem');
      item.tabIndex = 0;
      item.textContent = text;
      menu.append(item);
      return item;
    });
    document.body.append(trigger, menu);
    trigger.focus();

    // * still hidden for its first frames (its `visibility` transition): the browser refuses the focus there
    let visible = false;
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function(this: HTMLElement, options?: FocusOptions) {
      if(!visible && menu.contains(this)) return;
      focus.call(this, options);
    });

    contextMenuController.openBtnMenu(menu, undefined, trigger);
    for(let i = 0; i < 4; ++i) runFrame();
    expect(document.activeElement).toBe(trigger);

    visible = true;
    runFrame();
    expect(document.activeElement).toBe(items[0]);
    runFrame();
    expect(frames).toHaveLength(0);

    items[0].dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
    expect(document.activeElement).toBe(items[1]);
  });
});

describe('contextMenuController.isInMenuOpenedFrom', () => {
  afterEach(() => {
    contextMenuController.close();
    document.body.replaceChildren();
  });

  const menuFrom = (trigger: HTMLElement) => openTestMenu(contextMenuController, trigger);

  test('a press in the menu opened from within the part: yes; elsewhere, or opened from outside it: no', () => {
    const part = document.createElement('div');
    const trigger = document.createElement('button');
    part.append(trigger);
    const outside = document.createElement('button');
    document.body.append(part, outside);

    const {item} = menuFrom(trigger);
    expect(contextMenuController.isInMenuOpenedFrom(item, part)).toBe(true);
    expect(contextMenuController.isInMenuOpenedFrom(outside, part)).toBe(false);
    contextMenuController.close();

    const other = menuFrom(outside);
    expect(contextMenuController.isInMenuOpenedFrom(other.item, part)).toBe(false);
  });

  test('a submenu of it counts as the menu', () => {
    const part = document.createElement('div');
    const trigger = document.createElement('button');
    part.append(trigger);
    document.body.append(part);
    const {item} = menuFrom(trigger);
    const submenu = document.createElement('div');
    const subItem = document.createElement('div');
    submenu.append(subItem);
    document.body.append(submenu);
    contextMenuController.addAdditionalMenu(submenu, item, 1);
    expect(contextMenuController.isInMenuOpenedFrom(subItem, part)).toBe(true);
  });

  test('its backdrop (a press there only closes it) counts as the menu; a backdrop left after it closed does not', () => {
    const part = document.createElement('div');
    const trigger = document.createElement('button');
    part.append(trigger);
    const outside = document.createElement('button');
    document.body.append(part, outside);
    menuFrom(trigger);
    const backdrop = document.querySelector<HTMLElement>('.btn-menu-overlay');
    expect(backdrop).not.toBeNull();
    expect(contextMenuController.isInMenuOpenedFrom(backdrop!, part)).toBe(true);
    contextMenuController.close();
    expect(contextMenuController.isInMenuOpenedFrom(backdrop!, part)).toBe(false);

    menuFrom(outside);
    expect(contextMenuController.isInMenuOpenedFrom(document.querySelector('.btn-menu-overlay')!, part)).toBe(false);
  });

  test('no menu open: no', () => {
    const part = document.createElement('div');
    document.body.append(part);
    expect(contextMenuController.isInMenuOpenedFrom(part, part)).toBe(false);
  });
});

describe('contextMenuController submenus', () => {
  const makeMenu = () => {
    const menu = document.createElement('div');
    menu.className = 'btn-menu';
    document.body.append(menu);
    return menu;
  };

  const openWithSubmenu = () => {
    const trigger = document.createElement('div');
    document.body.append(trigger);
    const onClose = vi.fn();

    contextMenuController.openBtnMenu(makeMenu(), undefined, trigger, false);
    contextMenuController.addAdditionalMenu(makeMenu(), trigger, 1, onClose);
    return {trigger, onClose};
  };

  afterEach(() => {
    contextMenuController.close();
    document.body.replaceChildren();
  });

  it('tells a submenu closed on its own once, and never again with the menus that follow', () => {
    const {trigger, onClose} = openWithSubmenu();
    contextMenuController.closeMenusByLevel(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    contextMenuController.close();
    contextMenuController.openBtnMenu(makeMenu(), undefined, trigger, false);
    contextMenuController.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tells a submenu closed with its menu once', () => {
    const {trigger, onClose} = openWithSubmenu();
    contextMenuController.close();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
