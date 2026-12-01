import {afterEach, describe, expect, it, vi} from 'vitest';
import contextMenuController from '@helpers/contextMenuController';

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

describe('contextMenuController submenus', () => {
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
