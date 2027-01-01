import {beforeEach, describe, expect, it} from 'vitest';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadRun} from '../../scripts/langShots/analyze.mjs';
import {collectToastScreens} from '../../e2e/langShots/toastCatalog';

describe('the toasts to photograph', () => {
  // * a phrase renamed in lang.ts stops the whole walk, which no suite runs
  it('show phrases that lang.ts has', () => {
    expect(collectToastScreens().missing).toEqual([]);
  });
});

describe('screen runs made one', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-runs-'));
    return () => fs.rmSync(dir, {recursive: true, force: true});
  });

  const makeRun = (name: string, info: {runner: string[], packHash?: string}, item: string) => {
    fs.mkdirSync(path.join(dir, name, 'screens'), {recursive: true});
    fs.writeFileSync(path.join(dir, name, 'run.json'), JSON.stringify({runId: name, lang: 'en', packHash: '1', viewports: [{name: info.runner[0]}], ...info}));
    fs.writeFileSync(path.join(dir, name, 'screens', `${item}.json`), '{}');
  };
  const merge = () => execFileSync('node', ['scripts/langShots/mergeRuns.mjs', path.join(dir, 'all'), path.join(dir, 'one'), path.join(dir, 'two')], {stdio: 'pipe'});

  it('name every runner and screen of theirs', () => {
    makeRun('one', {runner: ['popups']}, 'a');
    makeRun('two', {runner: ['chat', 'popups']}, 'b');
    merge();
    const run = JSON.parse(fs.readFileSync(path.join(dir, 'all/run.json'), 'utf8'));
    expect(run.runner).toEqual(['popups', 'chat']);
    expect(run.viewports.map(({name}: {name: string}) => name)).toEqual(['popups', 'chat']);
    expect(fs.readdirSync(path.join(dir, 'all/screens'))).toEqual(['a.json', 'b.json']);
  });

  it('take a screen from the run where it came out', () => {
    makeRun('one', {runner: ['popups']}, 'a');
    makeRun('two', {runner: ['popups']}, 'a');
    fs.writeFileSync(path.join(dir, 'one/screens/a.json'), '{"failed": "never came up"}');
    fs.writeFileSync(path.join(dir, 'one/screens/b.json'), '{"failed": "never came up"}');
    merge();
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, 'all/screens', name), 'utf8'));
    expect([read('a.json'), read('b.json')]).toEqual([{}, {failed: 'never came up'}]);
  });

  it('take a screen that has its picture, and its parts from the run that took them all', () => {
    makeRun('one', {runner: ['chat']}, 'chat--kept--mobile');
    makeRun('two', {runner: ['chat']}, 'chat--kept--mobile');
    const write = (run: string, item: string, record: object, picture = true) => {
      const name = `chat--${item}--mobile`;
      fs.writeFileSync(path.join(dir, run, 'screens', name + '.json'), JSON.stringify({screenshot: name + '.png', run, ...record}));
      if(picture) fs.writeFileSync(path.join(dir, run, 'screens', name + '.png'), '');
    };
    write('one', 'kept', {}, false);
    write('two', 'kept', {});
    write('one', 'cut', {partial: true});
    write('one', 'cut.part2', {});
    write('one', 'cut.part3', {});
    write('one', 'gone.part2', {});
    write('two', 'cut', {});
    write('two', 'cut.part2', {});
    merge();
    const screens = path.join(dir, 'all/screens');
    const names = fs.readdirSync(screens).filter((name) => name.endsWith('.json'));
    expect(names.map((name) => JSON.parse(fs.readFileSync(path.join(screens, name), 'utf8')).run)).toEqual(['two', 'two', 'two']);
    expect(fs.readdirSync(screens).filter((name) => name.endsWith('.png'))).toHaveLength(3);
  });

  it('say nothing of a key by a screen that failed or was cut short', () => {
    makeRun('one', {runner: ['popups']}, 'a--mobile');
    const records = {'a--mobile': {}, 'b--mobile': {failed: 'never came up'}, 'c--mobile': {partial: true}, 'c.part2--mobile': {}};
    for(const [name, record] of Object.entries(records)) {
      fs.writeFileSync(path.join(dir, 'one/screens', name + '.json'), JSON.stringify(record));
    }
    const {screens, missed} = loadRun(path.join(dir, 'one'));
    expect(screens).toHaveLength(1);
    expect(missed).toHaveLength(2);
  });

  it('are refused when shot with different packs', () => {
    makeRun('one', {runner: ['popups']}, 'a');
    makeRun('two', {runner: ['chat'], packHash: '2'}, 'b');
    expect(merge).toThrow('another pack');
    expect(fs.existsSync(path.join(dir, 'all'))).toBe(false);
  });
});
