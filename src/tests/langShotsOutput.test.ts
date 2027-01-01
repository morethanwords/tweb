import fs from 'fs';
import path from 'path';
import {completeScreen, readScreen, startRun, writeScreen, type ScreenRecord} from '../../e2e/langShots/output';

const viewport = {name: 'mobile', w: 375, h: 812};
let runDir: string, shoots: boolean;
const page: any = {
  screenshot: async({path}: {path: string}) => {
    if(!shoots) throw new Error('timeout');
    fs.writeFileSync(path, 'png');
  },
  evaluate: async() => ({dpr: 1, w: 375, h: 812, rtl: false}),
  url: () => ''
};
const take = (state: Partial<ScreenRecord> = {}) => writeScreen(page, {surface: 'popup', item: 'a', viewport, theme: 'day', occurrences: [], errors: [], ...state});
const isTaken = () => !!readScreen('popup', 'a', 'mobile');

beforeAll(() => {
  vi.stubEnv('LANGSHOTS_RUN', `unit-${process.pid}`);
  ({runDir} = startRun({runner: 'popups', viewport}));
});
beforeEach(() => shoots = true);
afterAll(() => {
  fs.rmSync(runDir, {recursive: true, force: true});
  vi.unstubAllEnvs();
});

describe('a run that goes on takes again', () => {
  test('nothing that came out', async() => {
    expect(isTaken()).toBe(false);
    expect(await take()).toBe(true);
    expect(isTaken()).toBe(true);
  });

  test('a screen that never came up, or whose screenshot failed', async() => {
    await take({failed: 'never came up'});
    expect(isTaken()).toBe(false);
    shoots = false;
    expect(await take()).toBe(false);
    expect(isTaken()).toBe(false);
  });

  test('a screen cut short before its parts below the edge', async() => {
    await take({partial: true});
    expect(isTaken()).toBe(false);
    completeScreen('popup', 'a', 'mobile');
    expect(isTaken()).toBe(true);
  });

  test('a screen whose picture was deleted since', async() => {
    await take();
    fs.rmSync(path.join(runDir, 'screens/popup--a--mobile.png'));
    expect(isTaken()).toBe(false);
  });
});
