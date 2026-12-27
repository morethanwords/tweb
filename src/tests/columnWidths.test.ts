// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {tabFrame} from '@/tests/helpers/animationFrames';

const COLUMNS = ['column-left', 'column-center', 'column-right'];

let width = 1700;
let module: typeof import('@helpers/updateColumnWidths');
let columns: Record<string, HTMLElement>;

const resizeTo = async(value: number) => {
  width = value;
  window.dispatchEvent(new Event('resize'));
  await tabFrame();
};

const valueOf = (column: string, property: string) => columns[column].style.getPropertyValue(property);

beforeEach(async() => {
  width = 1700;
  localStorage.clear();
  document.documentElement.removeAttribute('style');
  document.body.replaceChildren(...COLUMNS.map((id) => {
    const element = document.createElement('div');
    element.id = id;
    return element;
  }));
  columns = Object.fromEntries(COLUMNS.map((id) => [id, document.getElementById(id)!]));
  vi.spyOn(window, 'innerWidth', 'get').mockImplementation(() => width);
  vi.resetModules();
  module = await import('@helpers/updateColumnWidths');
  module.installColumnWidthsUpdater();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('column widths: a value on the root restyles the whole page', () => {
  test.each([
    ['wide', 1700, 1500],
    ['where the chat narrows with the window', 1090, 1000],
    ['the left column floating', 720, 640]
  ])('a window\'s resize writes nothing there: %s', async(_, from, to) => {
    await resizeTo(from);
    const before = document.documentElement.style.cssText;
    await resizeTo(to);
    expect(document.documentElement.style.cssText).toBe(before);
  });

  test('nor does a sidebar\'s drag: the columns get the widths', () => {
    const before = document.documentElement.style.cssText;
    module.setUserPreferredLeft(420);
    module.setUserPreferredRight(400);
    expect(document.documentElement.style.cssText).toBe(before);
    expect(valueOf('column-left', '--left-column-visual-width')).toBe('420px');
    expect(valueOf('column-center', '--left-column-width')).toBe('420px');
    expect(valueOf('column-center', '--right-column-width')).toBe('400px');
    expect(valueOf('column-right', '--right-column-width')).toBe('400px');
  });

  test('a phone\'s width is known to the root from the first moment, whatever the width before it', async() => {
    // the middle column of 632px is 600px wide, as a phone of 600px is
    await resizeTo(632);
    await resizeTo(600);
    expect(document.documentElement.style.getPropertyValue('--middle-column-width-value')).toBe('600');
  });

  test('columns taken into another document (Document PiP) still get theirs', async() => {
    const other = document.implementation.createHTMLDocument();
    COLUMNS.forEach((id) => other.body.append(columns[id]));
    await resizeTo(500);
    await resizeTo(1200);
    module.setUserPreferredLeft(400);
    expect(valueOf('column-left', '--left-column-visual-width')).toBe('400px');
    expect(valueOf('column-center', '--page-chats-padding')).toBe('16px');
  });
});
