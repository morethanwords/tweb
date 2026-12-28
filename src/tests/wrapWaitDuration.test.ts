// @vitest-environment ./src/tests/domEnv.ts
import {DURATION_LANG_KEYS, wrapWaitDuration} from '@components/wrappers/wrapDuration';
import {DurationType} from '@helpers/formatDuration';
import * as langPack from '@lib/langPack';

afterEach(() => void vi.restoreAllMocks());

test.each([
  [45, DurationType.Seconds, 45],
  [61, DurationType.Minutes, 2],
  [3570, DurationType.Hours, 1],
  [5400, DurationType.Hours, 2],
  [7200, DurationType.Hours, 2],
  [90000, DurationType.Days, 2]
])('a wait of %i seconds is never told of as a shorter one', (seconds, type, count) => {
  const i18n = vi.spyOn(langPack, 'i18n').mockImplementation(() => document.createElement('span'));
  wrapWaitDuration(seconds);
  expect(i18n).toHaveBeenCalledExactlyOnceWith(DURATION_LANG_KEYS[type], [count]);
});
