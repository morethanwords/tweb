// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import getTimeFormat from '@helpers/getTimeFormat';

const browser = vi.hoisted(() => ({IS_FIREFOX: false, IS_CHROMIUM: false}));
vi.mock('@environment/userAgent', () => browser);

// what an <input type="time"> with 15:00 in it measures under a system of 12 hours (en_US) and of 24 (de_DE)
const MEASURED: [browser: string, width: number, format: 'h12' | 'h23'][] = [
  ['Firefox', 94, 'h12'],
  ['Firefox', 63, 'h23'],
  ['WebKit', 113, 'h12'],
  ['WebKit', 101, 'h23'],
  ['Chromium', 108, 'h12'],
  ['Chromium', 110, 'h12'],
  ['Chromium', 81, 'h23']
];

describe('the clock of the system, by the width of a time field', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(MEASURED)('in %s %i px is %s', (engine, width, format) => {
    browser.IS_FIREFOX = engine === 'Firefox';
    browser.IS_CHROMIUM = engine === 'Chromium';
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width);
    expect(getTimeFormat()).toBe(format);
  });
});
