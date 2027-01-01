import {readFileSync} from 'fs';
import {createRequire} from 'module';
import {describe, expect, it} from 'vitest';
import {budgetOf, translatedWidth} from '../../scripts/langShots/analyze.mjs';
import {measureEn} from '../../scripts/langShots/widthsMeasure.mjs';
import lang from '../lang';
import langSign from '../langSign';

const require = createRequire(import.meta.url);
const {WIDTHS_FILE} = require('../scripts/lib/langWidths.js');

type Width = {n: number, slot: string, w: number, s: number, hard?: boolean, lines?: number, caps?: boolean, asEnglish?: boolean, at: string};

const widths: {slots: Record<string, unknown>, keys: Record<string, Width>} = JSON.parse(readFileSync(WIDTHS_FILE, 'utf8'));
const strings: Record<string, string | Record<string, string>> = {...lang, ...langSign};
const formsOf = (key: string) => {
  const value = strings[key];
  return typeof(value) === 'string' ? [value] : Object.values(value);
};

describe('the local measure of a width in en', () => {
  // * every budget of langWidths.json was counted by this measure
  it.each([
    ['Mute', 5],
    ['MUTE', 5],
    ['Выключить уведомления', 24],
    ['日本語テキスト', 14],
    ['Hello 😀', 7],
    ['a\nb', 2],
    ['**bold**', 4],
    ['[link](https://t.me/)', 3],
    ['__it__ x', 6],
    ['%s', 10],
    ['%1$s and %2$s', 24],
    ['%s %s %s', 31],
    ['%@', 10],
    ['un1 un2', 20],
    ['fun1 run2 un3', 19],
    ['{count}', 10],
    ['{1,2}', 4],
    ['%d', 5],
    ['x %d', 6],
    ['%1$.2f', 5],
    ['%s%%', 11],
    ['100%', 5],
    ['AVAVAVAVAVAVAVAVAVAVAVAVAVAVAVAVAVAVAVAV', 52],
    ['ffi fl ff fi ffl office', 14],
    ['non‑breaking‑hyphen‑x‑y‑z', 23],
    ['→→→→→→→→→→', 20],
    ['You scored %1$s', 20],
    ['%s changed the channel title to %s', 45],
    ['Right-click on a chat and choose **%s** or **%s**.', 52]
  ])('%j is %i en', (text, en) => {
    expect(measureEn(text)).toBe(en);
  });
});

describe('width budgets of the English pack', () => {
  const entries = Object.entries(widths.keys);

  it('annotates only keys of the pack, in catalogued slots', () => {
    for(const [key, width] of entries) {
      expect(strings, key).toHaveProperty([key]);
      expect(widths.slots, `${key}: slot ${width.slot}`).toHaveProperty([width.slot]);
    }
  });

  it('gives every key a budget its English fits', () => {
    const tooWide = entries.filter(([key, {n}]) => Math.max(...formsOf(key).map(measureEn)) > n)
    .map(([key, {n}]) => `${key}: ${Math.max(...formsOf(key).map(measureEn))} en > ${n}`);
    expect(tooWide).toEqual([]);
  });

  it('counts every budget from the width and the font size it was measured at', () => {
    for(const [key, {n, w, s, lines, caps, asEnglish, hard}] of entries) {
      const counted = budgetOf({width: w, fontSize: s, lines, caps});
      expect(n, key).toBeGreaterThanOrEqual(1);
      expect(n, key).toBeLessThanOrEqual(1000);
      if(asEnglish) {
        // * the screen showed the English whole in a slot counted narrower: the budget is the English's own width
        expect(n, key).toBe(Math.max(...formsOf(key).map(measureEn)));
        expect(counted, key).toBeLessThan(n);
      } else {
        expect(n, key).toBe(Math.min(counted, 1000));
      }

      if(hard) {
        expect(lines, `${key}: a hard budget is a single line's`).toBeUndefined();
        expect(asEnglish, `${key}: a hard budget is the slot's, not the English's own width`).toBeUndefined();
      }
    }
  });

  // * a hard budget turns translations away: one that a translation of common length does not fit forces a wrong word
  it('are hard only where a translation of common length fits', () => {
    expect([6, 10, 13, 20, 30, 50, 70, 100].map(translatedWidth)).toEqual([18, 30, 36, 50, 60, 80, 98, 140]);
    const cramped = entries.filter(([key, {n, hard}]) => hard && n < translatedWidth(Math.max(...formsOf(key).map(measureEn))))
    .map(([key]) => key);
    expect(cramped).toEqual([]);
  });
});
