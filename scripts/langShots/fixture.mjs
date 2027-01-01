#!/usr/bin/env node
// Usage: node scripts/langShots/fixture.mjs <outDir> [--long]
// A synthetic run in the layout of a real one, drawn from real keys with Playwright; `--long` stretches the texts
// by half, standing in for a translation to compare against.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {chromium} from '@playwright/test';

const require = createRequire(import.meta.url);
const {readLangStrings} = require('../../src/scripts/lib/readLangStrings.js');

const outDir = path.resolve(process.argv[2] || '');
const long = process.argv.includes('--long');
if(!process.argv[2]) {
  console.error('Usage: fixture.mjs <outDir> [--long]');
  process.exit(2);
}

const VIEWPORTS = [{name: 'desktop', w: 1280, h: 800}, {name: 'mobile', w: 375, h: 812}];
const ITEMS = [['popup', 'alpha'], ['popup', 'beta'], ['popup', 'gamma'], ['settings', 'AppGeneralSettingsTab'], ['settings', 'AppPrivacyTab']];
const SLOT_WIDTHS = [90, 140, 220, 320];
const PER_SCREEN = 14;

const strings = readLangStrings().filter(({plural, value}) => (!plural || plural === 'other') && value && value.length < 80 && !value.includes('\n'));
const pick = (seed) => Array.from({length: PER_SCREEN}, (_, i) => strings[(seed * 97 + i * 211) % strings.length]);

const screenHtml = (rows) => `<style>
body{margin:0;font:15px sans-serif;background:#fff}
.row{margin:6px 16px;padding:4px 8px;background:#eef}
.slot{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.wrap{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.up{text-transform:uppercase;font-size:12px}
.hid{display:none}
</style>${rows.map((row, i) => `<div class="row"><span class="slot ${row.cls}" style="width:${row.width}px" data-i="${i}">${row.text}</span></div>`).join('')}`;

function measure(rows) {
  return [...document.querySelectorAll('.slot')].map((slot, i) => {
    const style = getComputedStyle(slot);
    const range = document.createRange();
    range.selectNodeContents(slot);
    const rects = [...range.getClientRects()].map((r) => ({x: r.x, y: r.y, w: r.width, h: r.height}));
    const box = slot.getBoundingClientRect();
    const visible = slot.checkVisibility();
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
    const overflow = slot.scrollWidth - slot.clientWidth;
    const clamped = slot.scrollHeight - slot.clientHeight > 1;
    const truncated = visible && (overflow > 1 || clamped);
    return {
      key: rows[i].key,
      kind: 'text',
      text: slot.textContent,
      rects,
      bbox: {x: box.x, y: box.y, w: box.width, h: box.height},
      visible,
      inViewport: box.bottom <= innerHeight,
      slot: {
        path: `.row > .slot:nth-child(${i + 1})`,
        width: box.width,
        height: box.height,
        fontSize: parseFloat(style.fontSize),
        fontFamily: style.fontFamily,
        fontWeight: style.fontWeight,
        lineHeight,
        whiteSpace: style.whiteSpace,
        textOverflow: style.textOverflow,
        lineClamp: clamped || style.webkitLineClamp !== 'none' ? 2 : null,
        textTransform: style.textTransform,
        lines: Math.max(1, Math.round(slot.scrollHeight / lineHeight))
      },
      truncated,
      truncation: truncated ? (clamped ? 'clamp' : 'ellipsis') : undefined,
      overflowPx: truncated ? Math.max(0, overflow) : undefined
    };
  });
}

fs.rmSync(path.join(outDir, 'screens'), {recursive: true, force: true});
fs.mkdirSync(path.join(outDir, 'screens'), {recursive: true});
const browser = await chromium.launch();
const runId = path.basename(outDir);
let seed = 1;
for(const viewport of VIEWPORTS) {
  const page = await browser.newPage({viewport: {width: viewport.w, height: viewport.h}});
  for(const [surface, item] of ITEMS) {
    const rows = pick(seed++).map((entry, i) => {
      const text = long ? entry.value + ' ' + entry.value.slice(0, Math.ceil(entry.value.length / 2)) : entry.value;
      const cls = i % 5 === 3 ? 'wrap' : i % 7 === 6 ? 'hid' : i % 6 === 5 ? 'up' : '';
      return {key: entry.key, text: text.replace(/[<&]/g, ''), width: SLOT_WIDTHS[i % SLOT_WIDTHS.length], cls};
    });
    await page.setContent(screenHtml(rows));
    const occurrences = await page.evaluate(`(${measure.toString()})(${JSON.stringify(rows)})`);
    const screenId = `${surface}--${item}--${viewport.name}`;
    await page.screenshot({path: path.join(outDir, 'screens', `${screenId}.png`)});
    fs.writeFileSync(path.join(outDir, 'screens', `${screenId}.json`), JSON.stringify({
      screenId, surface, item, viewport, theme: 'day', dir: 'ltr', url: `/?fixture=${item}`,
      screenshot: `${screenId}.png`, shotSize: {w: viewport.w, h: viewport.h}, dpr: 1, occurrences,
      errors: item === 'gamma' && viewport.name === 'mobile' ? ['story failed to open'] : []
    }));
  }

  await page.close();
}

await browser.close();
fs.writeFileSync(path.join(outDir, 'run.json'), JSON.stringify({
  runId, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), lang: 'en', pack: long ? 'fixture-long' : 'local-en', commit: 'fixture', runner: ['fixture'], viewports: VIEWPORTS
}, null, 2));
console.log(`fixture written to ${outDir}`);
