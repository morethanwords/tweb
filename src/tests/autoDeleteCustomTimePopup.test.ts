// @vitest-environment ./src/tests/domEnv.ts
const feedProps = vi.hoisted(() => vi.fn());

vi.mock('@components/popups/indexTsx', () => ({default: {}, createPopup: vi.fn()}));
vi.mock('@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup/content', () => ({
  AutoDeleteMessagesCustomTimePopupContent: class {
    public feedProps = feedProps;
  }
}));

import showAutoDeleteMessagesCustomTimePopup from '@components/sidebarLeft/tabs/autoDeleteMessages/customTimePopup';
import {customTimeOptions} from '@components/sidebarLeft/tabs/autoDeleteMessages/options';

const DAY = 86400;

test.each([
  ['two months set on iOS', 60 * DAY],
  ['half a year set on iOS', 180 * DAY],
  ['a week', 7 * DAY]
])('%s: the wheel opens on a period it has, not on Never', (_, period) => {
  feedProps.mockClear();
  showAutoDeleteMessagesCustomTimePopup({
    descriptionLangKey: 'AutoDeleteMessages.InfoChat',
    period,
    HotReloadGuard: (() => {}) as any,
    onFinish: () => {}
  });

  const {initialPeriod} = feedProps.mock.calls[0][0];
  expect(customTimeOptions.map(({value}) => value)).toContain(initialPeriod);
  expect(Math.abs(initialPeriod - period)).toBeLessThanOrEqual(6 * DAY);
});
