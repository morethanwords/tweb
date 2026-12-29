// @vitest-environment ./src/tests/domEnv.ts
const feedProps = vi.hoisted(() => vi.fn());

vi.mock('@components/popups/indexTsx', () => ({default: {}, createPopup: vi.fn()}));
vi.mock('@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup/content', () => ({
  AutoDeleteMessagesCustomTimePopupContent: class {
    public feedProps = feedProps;
  }
}));

import showAutoDeleteMessagesCustomTimePopup from '@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup';

const DAY = 86400;

test.each([
  ['two months set on iOS', 60, 62],
  ['four months set on iOS', 120, 124],
  ['half a year set on iOS', 180, 186],
  ['a week', 7, 7],
  ['a period close to a week, which the wheel does not have', 7.5, 7.5]
])('%s: the wheel opens on it', (_, days, shownDays) => {
  feedProps.mockClear();
  showAutoDeleteMessagesCustomTimePopup({
    descriptionLangKey: 'AutoDeleteMessages.InfoChat',
    period: days * DAY,
    HotReloadGuard: (() => {}) as any,
    onFinish: () => {}
  });

  expect(feedProps.mock.calls[0][0].initialPeriod).toBe(shownDays * DAY);
});
