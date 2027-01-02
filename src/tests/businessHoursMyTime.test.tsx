// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import type {BusinessWeeklyOpen, BusinessWorkHours, Timezone} from '@layer';

vi.mock('@hooks/useResizeObserver', () => ({useResizeObserver: () => (): void => undefined}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@helpers/solid/animations', () => ({default: (props: any) => props.children}));
vi.mock('@components/rowTsx', () => ({
  default: Object.assign((props: any) => <div>{props.children}</div>, {
    Icon: (): null => null,
    Title: (props: any) => <div class="today">{props.titleRight}</div>,
    Subtitle: (props: any) => <div>{props.subtitleRight}</div>
  })
}));

import BusinessHours from '@components/businessHours';

const HOUR = 60;
const DAY = 24 * HOUR;

test('in the time of this device the first hours are those of its own day', async() => {
  // Thursday evening here, Friday morning fourteen hours ahead; open there from Monday to Friday, 9:00-18:00
  vi.useFakeTimers({now: new Date(2026, 11, 24, 20)});
  const weekly_open = Array.from({length: 5}, (_, day): BusinessWeeklyOpen => ({
    _: 'businessWeeklyOpen', start_minute: day * DAY + 9 * HOUR, end_minute: day * DAY + 18 * HOUR
  }));
  const hours: BusinessWorkHours = {_: 'businessWorkHours', pFlags: {}, timezone_id: 'there', weekly_open};
  const timezone: Timezone = {_: 'timezone', id: 'there', name: 'There', utc_offset: (-new Date().getTimezoneOffset() + 14 * HOUR) * 60};
  const root = document.body.appendChild(document.createElement('div'));
  const dispose = render(() => <BusinessHours hours={() => hours} timezones={() => [timezone]} />, root);
  const today = () => root.querySelector('.today')!.textContent;

  try {
    expect(today()).toMatch(/^09:00/);
    root.querySelector<HTMLElement>('.business-hours-switch-time')!.click();
    expect(today()).toMatch(/^(19|07):00/);
  } finally {
    dispose();
    root.remove();
    vi.useRealTimers();
  }
});
