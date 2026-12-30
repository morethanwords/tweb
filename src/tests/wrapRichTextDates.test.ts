// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/richTextDom';
import {getMiddleware} from '@helpers/middleware';
import type {MessageEntity} from '@layer';
import I18n from '@lib/langPack';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import rootScope from '@lib/rootScope';
import lang from '@/lang';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';
import {restoreDeviceClock, SERVER_NOW, skewDeviceClock} from '@/tests/helpers/serverClock';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const lifetime = getMiddleware();

beforeEach(() => applyCachedLangPack('en', lang));

afterEach(() => {
  lifetime.clean();
  document.body.replaceChildren();
  restoreDeviceClock();
  I18n.setTimeFormat(undefined!, false);
});

function renderDate(date: number, pFlags: MessageEntity.messageEntityFormattedDate['pFlags']) {
  const fragment = wrapRichText('Starts then', {
    entities: [{_: 'messageEntityFormattedDate', offset: 7, length: 4, date, pFlags}],
    middleware: lifetime.get()
  });
  const element = fragment.querySelector<HTMLElement>('.formatted-date')!;
  document.body.append(fragment);
  return element;
}

test('a countdown stays in the future when the device is twenty minutes fast', () => {
  skewDeviceClock(20 * 60);
  const date = renderDate(SERVER_NOW + 10 * 60, {relative: true});
  expect(date.textContent).toBe('in 10 minutes');
});

test('an open countdown follows a clock correction and ticks at the new interval', () => {
  vi.useFakeTimers({now: SERVER_NOW * 1000});
  const date = renderDate(SERVER_NOW + 10 * 60 + 15, {relative: true});
  expect(date.textContent).toBe('in 10 minutes');
  rootScope.dispatchEventSingle('server_time_offset', 10 * 60);
  expect(date.textContent).toBe('in 15 seconds');
  vi.advanceTimersByTime(1000);
  expect(date.textContent).toBe('in 14 seconds');
  lifetime.clean();
  expect(vi.getTimerCount()).toBe(0);
});

test.each([
  [{short_time: true}, '18:30', '06:30 PM'],
  [{long_time: true}, '18:30:45', '06:30:45 PM']
] as const)('switching hour cycles updates %o in place', (flags, h23, h12) => {
  I18n.setTimeFormat('h23', false);
  const date = renderDate(+new Date(2026, 11, 31, 18, 30, 45) / 1000, flags);
  const text = date.firstChild;
  expect(date.textContent).toBe(h23);

  I18n.setTimeFormat('h12');
  expect(date.textContent).toBe(h12);
  expect(date.firstChild).toBe(text);
  expect(date.dataset.originalText).toBe('then');
  expect(date.dataset.fakeText).toBe(h12);

  I18n.setTimeFormat('h23');
  expect(date.textContent).toBe(h23);
});

test('changing language updates all dates in a message without restarting its countdown', async() => {
  const date = +new Date(2026, 11, 31, 18, 30) / 1000;
  vi.useFakeTimers({now: (date - 15) * 1000});
  I18n.setTimeFormat('h23', false);
  const fragment = wrapRichText('a b c', {
    entities: [
      {_: 'messageEntityFormattedDate', offset: 0, length: 1, date, pFlags: {long_date: true}},
      {_: 'messageEntityFormattedDate', offset: 2, length: 1, date, pFlags: {long_date: true, short_time: true}},
      {_: 'messageEntityFormattedDate', offset: 4, length: 1, date, pFlags: {relative: true}}
    ],
    middleware: lifetime.get()
  });
  const dates = fragment.querySelectorAll<HTMLElement>('.formatted-date');
  document.body.append(fragment);
  const textNodes = Array.from(dates, (element) => element.firstChild);
  expect(dates[0].textContent).toContain('December');
  expect(dates[2].textContent).toBe('in 15 seconds');
  vi.advanceTimersByTime(500);

  await applyCachedLangPack('ru', {'FormattedDate.InSeconds': {other_value: 'через %1$d секунд'}});
  expect.soft(dates[0].textContent).toContain('декабря');
  expect.soft(dates[1].textContent).toContain('декабря');
  expect.soft(dates[2].textContent).toBe('через 15 секунд');
  dates.forEach((element, index) => {
    expect(element.firstChild).toBe(textNodes[index]);
    expect(element.dataset.fakeText).toBe(element.textContent);
  });
  vi.advanceTimersByTime(500);
  expect(dates[2].textContent).toBe('через 14 секунд');
  expect(vi.getTimerCount()).toBe(1);
});
