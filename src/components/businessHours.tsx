import {createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import eachMinute from '@helpers/eachMinute';
import deepEqual from '@helpers/object/deepEqual';
import OpeningHours from '@helpers/openingHours';
import {BusinessWorkHours, Timezone} from '@layer';
import RowTsx from '@components/rowTsx';
import I18n, {i18n} from '@lib/langPack';
import {getWeekDays, ONE_DAY_MINUTES, ONE_WEEK_MINUTES} from '@helpers/date';
import rotateArray from '@helpers/array/rotate';
import {copyTextToClipboard} from '@helpers/clipboard';
import {toastNew} from '@components/toast';
import Animated from '@helpers/solid/animations';
import {useResizeObserver} from '@hooks/useResizeObserver';

type BusinessHoursRow = {
  periods: string[],
  weekDay: string
};

export default function BusinessHours(props: {
  hours: () => BusinessWorkHours,
  timezones: () => Timezone[]
}) {
  const [expanded, setExpanded] = createSignal(false);
  const [showInMyTimezone, setShowInMyTimezone] = createSignal(false);
  const [detailsHeight, setDetailsHeight] = createSignal(0);
  const observeResize = useResizeObserver();
  const [minute, setMinute] = createSignal(0);
  onCleanup(eachMinute(() => setMinute((minute) => minute + 1), false));

  const model = createMemo(() => {
    minute();
    const workHours = props.hours();
    const timezones = props.timezones();
    if(!workHours || !timezones) {
      return;
    }

    const timezone = timezones.find((timezone) => timezone.id === workHours.timezone_id);
    const currentUtcOffset = -new Date().getTimezoneOffset();
    const valueUtcOffset = !timezone ? 0 : timezone.utc_offset / 60;
    const utcOffset = currentUtcOffset - valueUtcOffset;
    const isDifferentTimezone = !!utcOffset;
    const useMyTimezone = isDifferentTimezone ? showInMyTimezone() : true;
    const is24x7 = OpeningHours.is24x7(workHours);
    const weeklyOpen = workHours.weekly_open;
    const {openNow, nowPeriodTime, nowWeekday} = OpeningHours.isOpenNow(weeklyOpen, utcOffset);

    const formatDay = (day: Parameters<typeof OpeningHours.isFull>[0], index?: number) => {
      if(index === 0 && !openNow && !expanded()) {
        let opensPeriodTime = -1;
        for(let i = 0; i < weeklyOpen.length; ++i) {
          const weekly = weeklyOpen[i];
          if(nowPeriodTime < weekly.start_minute) {
            opensPeriodTime = weekly.start_minute;
            break;
          }
        }

        if(opensPeriodTime === -1 && weeklyOpen.length) {
          opensPeriodTime = weeklyOpen[0].start_minute;
        }

        if(opensPeriodTime === -1) {
          return [I18n.format('BusinessHoursProfileClose', true)];
        }

        const diff = opensPeriodTime < nowPeriodTime ?
          opensPeriodTime + (ONE_WEEK_MINUTES - nowPeriodTime) :
          opensPeriodTime - nowPeriodTime;
        if(diff < 60) {
          return [I18n.format('BusinessHoursProfileOpensInMinutes', true, [diff])];
        }
        if(diff < ONE_DAY_MINUTES) {
          return [I18n.format('BusinessHoursProfileOpensInHours', true, [Math.ceil(diff / 60)])];
        }
        return [I18n.format('BusinessHoursProfileOpensInDays', true, [Math.ceil(diff / ONE_DAY_MINUTES)])];
      }

      if(OpeningHours.isFull(day)) {
        return [I18n.format('BusinessHoursProfileOpen', true)];
      }

      // * a line of the profile is short of room, the copied text (it has no index) is not
      const result = day.map((period) => period.toString(index !== undefined));
      return result.length ? result : [I18n.format('BusinessHoursProfileClose', true)];
    };

    // * hours moved to this device's time are moved to its days too
    const firstDay = useMyTimezone ? (new Date().getDay() + 6) % 7 : nowWeekday;
    const daysHours = rotateArray(OpeningHours.getDaysHours(
      useMyTimezone ? OpeningHours.adaptWeeklyOpen(weeklyOpen, utcOffset) : weeklyOpen
    ), firstDay);
    const days = daysHours.map(formatDay);
    const weekDays = rotateArray(getWeekDays(), firstDay);
    const rows: BusinessHoursRow[] = days.map((periods, index) => ({
      periods: index === 0 ? periods.slice(1) : periods,
      weekDay: weekDays[index]
    }));
    const text = rotateArray(daysHours.map((day, index) => (
      `${weekDays[index]}: ${formatDay(day).join(', ')}`
    )), -firstDay).join('\n');

    return {
      is24x7,
      isDifferentTimezone,
      openNow,
      rows,
      today: is24x7 ? I18n.format('BusinessHoursProfileFullOpen', true) : days[0][0],
      text
    };
  }, undefined, {equals: deepEqual});

  return (
    <RowTsx
      class="business-hours-container"
      classList={{'is-expanded': expanded()}}
      style={{
        'padding-bottom': expanded() && !model()?.is24x7 && detailsHeight() ?
          `${10 + detailsHeight()}px` :
          undefined
      }}
      clickable={() => {
        if(!model()?.is24x7) {
          setExpanded((value) => !value);
        }
      }}
      contextMenu={{
        buttons: [{
          icon: 'copy',
          text: 'Copy',
          onClick: () => {
            copyTextToClipboard(model()?.text || '');
            toastNew({langPackKey: 'BusinessHoursCopied'});
          }
        }]
      }}
    >
      <RowTsx.Icon icon="time_filled" />
      <RowTsx.Title titleRight={model()?.today} titleRightSecondary>
        {(() => {
          const current = model();
          return current && (
            <span class={current.openNow ? 'green' : 'danger'}>
              {i18n(current.openNow ? 'BusinessHoursProfileNowOpen' : 'BusinessHoursProfileNowClosed')}
            </span>
          );
        })()}
      </RowTsx.Title>
      <RowTsx.Subtitle
        subtitleRight={(
          <Show when={model()?.isDifferentTimezone}>
            <span
              class="business-hours-switch-time"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setShowInMyTimezone((value) => !value);
                setExpanded(true);
              }}
            >
              {i18n(showInMyTimezone() ? 'BusinessHoursProfileSwitchMy' : 'BusinessHoursProfileSwitchLocal')}
            </span>
          </Show>
        )}
      >
        {i18n('BusinessHoursProfile')}
      </RowTsx.Subtitle>
      <div class="business-hours-anchor">
        <Animated type="cross-fade">
          <Show keyed when={!model()?.is24x7 && model()}>{(current) => (
            <div
              ref={(element) => {
                observeResize(element, ({size}) => setDetailsHeight(size.height));
              }}
              class="business-hours"
            >
              <For each={current.rows}>{({periods, weekDay}, dayIndex) => (
                <For each={periods}>{(period, periodIndex) => (
                  <div class="business-hours-row">
                    <div class="business-hours-row-day">
                      {dayIndex() !== 0 && periodIndex() === 0 ? weekDay : ''}
                    </div>
                    <div class="business-hours-row-time" dir="auto">{period}</div>
                  </div>
                )}</For>
              )}</For>
            </div>
          )}</Show>
        </Animated>
      </div>
    </RowTsx>
  );
}
