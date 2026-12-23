import {afterEach, describe, expect, test} from 'vitest';
import contextMenuController from '@helpers/contextMenuController';

afterEach(() => {
  contextMenuController.close();
  document.body.replaceChildren();
});

function menuFrom(trigger: HTMLElement) {
  const menu = document.createElement('div');
  menu.className = 'btn-menu';
  const item = document.createElement('div');
  menu.append(item);
  document.body.append(menu);
  contextMenuController.openBtnMenu(menu, undefined, trigger, false);
  return {menu, item};
}

describe('contextMenuController.isInMenuOpenedFrom', () => {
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
    expect(contextMenuController.isInMenuOpenedFrom(backdrop, part)).toBe(true);
    contextMenuController.close();
    expect(contextMenuController.isInMenuOpenedFrom(backdrop, part)).toBe(false);

    menuFrom(outside);
    expect(contextMenuController.isInMenuOpenedFrom(document.querySelector('.btn-menu-overlay'), part)).toBe(false);
  });

  test('no menu open: no', () => {
    const part = document.createElement('div');
    document.body.append(part);
    expect(contextMenuController.isInMenuOpenedFrom(part, part)).toBe(false);
  });
});
