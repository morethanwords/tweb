import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {batch, createEffect, createMemo, createSignal, For, JSX, onCleanup, onMount, Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import mediaSizes from '@helpers/mediaSizes';
import I18n, {i18n, LangPackKey, FormatterArguments} from '@lib/langPack';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {createTimeInputs, padTime} from '@components/timeInputs';
import rootScope from '@lib/rootScope';
import ListenerSetter from '@helpers/listenerSetter';
import {formatTime, earliestSelectableMinuteMs, isSameDay, MILLIS_IN_MINUTE, timeOnDay} from '@helpers/date';
import suggestPostStyles from '@components/chat/suggestPostPopup/styles.module.scss';
import {wrapReplyMedia} from '@components/chat/replyContainer';
import createMiddleware from '@helpers/solid/createMiddleware';
import {Message, MessagesFilter} from '@layer';
import {ScrollableContextValue} from '@components/scrollable2';
import smoothScrollBehavior from '@helpers/dom/smoothScrollBehavior';

// Layout constants — keep in sync with _datePicker.scss
// CSS uses --date-picker-cell: 2.5rem and html font-size: 16px ⇒ 40px.
// Grid row-gap: 0.25rem ⇒ 4px (only between cell rows; not above first row).
const CELL_HEIGHT = 40;
const MONTH_LABEL_HEIGHT = 40;
const WEEKDAY_HEIGHT = 40;
const ROW_GAP = 4;
const SCROLL_BUFFER_PX = 200;

const getMaxScheduleDate = (now: number) => {
  const date = new Date(now);
  date.setFullYear(date.getFullYear() + 1);
  date.setDate(date.getDate() - 1);
  return date;
};

const checkDate = (date: Date, now: number, addMinutes?: number) => {
  const ret = date.getTime() > getMaxScheduleDate(now).getTime() ? new Date(now) : date;
  if(addMinutes) {
    ret.setMinutes(ret.getMinutes() + addMinutes);
  }
  return ret;
};

const monthKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const dayKeyFromTimestamp = (ts: number) => {
  const d = new Date(ts);
  return dayKey(d);
};

let weekendDaysCache: Set<number> | undefined;
function getWeekendDays(): Set<number> {
  if(weekendDaysCache) return weekendDaysCache;
  try {
    const langCode = I18n.getLastRequestedLangCode?.() || 'en';
    const locale = new Intl.Locale(langCode) as Intl.Locale & {
      weekInfo?: {weekend: number[]},
      getWeekInfo?: () => {weekend: number[]}
    };
    const info = typeof locale.getWeekInfo === 'function' ? locale.getWeekInfo() : locale.weekInfo;
    if(info && Array.isArray(info.weekend)) {
      weekendDaysCache = new Set(info.weekend.map((d) => d % 7));
      return weekendDaysCache;
    }
  } catch{}
  weekendDaysCache = new Set([0, 6]);
  return weekendDaysCache;
}
const isWeekend = (date: Date) => getWeekendDays().has(date.getDay());

type BaseDatePickerPopupOptions = {
  initDate: Date,
  minDate?: Date,
  maxDate?: Date,
  withTime?: boolean,
  addMinutes?: boolean,
  btnConfirmLangKey?: LangPackKey,
  sendTodayLangKey?: LangPackKey,
  sendDateLangKey?: LangPackKey,
  minSendDateLangKey?: LangPackKey,
  minTimeDate?: Date,
  // Supply milliseconds on the same clock as minTimeDate. Server-dated bounds need the server clock while the picker stays open.
  now?: () => number,
  bodyAfter?: () => JSX.Element,
  headerActions?: () => JSX.Element,
  footerAfter?: () => JSX.Element,
  peerId?: PeerId,
  threadId?: number,
  mediaFilter?: MessagesFilter['_'],
  multiSelect?: boolean,
  canMultiSelect?: boolean,
  onPickRange?: (fromTimestamp: number, toTimestamp: number) => void,
  multiSelectAction?: {
    langKey: LangPackKey,
    isDanger?: boolean,
    // `to` defaults to `from` when only the start endpoint has been picked.
    // Return value is forwarded to the footer button: a Promise pends the
    // button (disabled while awaiting); a literal `false` keeps the popup open
    // without hiding it on rejection.
    callback: (fromTimestamp: number, toTimestamp: number) => unknown
  }
};

export type DatePickerPopupOptions = BaseDatePickerPopupOptions & {
  /** `false` keeps the picker open: the time picked will not do */
  onPick: (timestamp: number) => void | boolean,
  btnDangerLangKey?: undefined
};

export type DatePickerPopupOptionsWithDanger = BaseDatePickerPopupOptions & {
  /** `false` keeps the picker open: the time picked will not do; `undefined` when the danger button is pressed */
  onPick(timestamp?: number): void | boolean,
  btnDangerLangKey: LangPackKey | undefined
};

export const DATE_PICKER_POPUP_KIND = Symbol('date-picker-popup');

type CellModel =
  | {kind: 'day', date: Date, timestamp: number, disabled: boolean}
  | {kind: 'spacer', key: string};

type MonthSection = {
  date: Date,
  key: string,
  cells: CellModel[],
  rows: number,
  height: number,
  offset: number
};

export default function showDatePickerPopup(opts: DatePickerPopupOptions): void;
export default function showDatePickerPopup(opts: DatePickerPopupOptionsWithDanger): void;
export default function showDatePickerPopup(opts: DatePickerPopupOptions | DatePickerPopupOptionsWithDanger): void {
  const minDate = opts.minDate || new Date('2013-08-01T00:00:00');
  minDate.setHours(0, 0, 0, 0);

  const now = opts.now ?? Date.now;
  const maxDate = opts.maxDate || (opts.withTime ? getMaxScheduleDate(now()) : new Date(now()));
  maxDate.setHours(0, 0, 0, 0);

  const initDate = checkDate(opts.initDate, now(), opts.addMinutes ? 10 : undefined);
  if(initDate < minDate) {
    initDate.setFullYear(minDate.getFullYear(), minDate.getMonth(), minDate.getDate());
  }

  if(opts.minTimeDate) {
    const minInit = earliestSelectableMinuteMs(opts.minTimeDate.getTime(), now());
    if(initDate.getTime() < minInit) initDate.setTime(minInit);
  }

  const initHours = initDate.getHours();
  const initMinutes = initDate.getMinutes();
  initDate.setHours(0, 0, 0, 0);

  function Inner() {
    const listenerSetter = new ListenerSetter();

    const [selectedDate, setSelectedDate] = createSignal<Date>(initDate);
    const [selectionStart, setSelectionStart] = createSignal<Date | null>(null);
    const [selectionEnd, setSelectionEnd] = createSignal<Date | null>(null);

    const [multiSelectActive, setMultiSelectActive] = createSignal(!!opts.multiSelect);
    const showMultiSelectToggle = !!(opts.canMultiSelect || opts.onPickRange || opts.multiSelectAction);

    function toggleMultiSelect() {
      batch(() => {
        const next = !multiSelectActive();
        setMultiSelectActive(next);
        setSelectionStart(null);
        setSelectionEnd(null);
      });
    }

    const [scrollTop, setScrollTop] = createSignal(0);
    const [viewportHeight, setViewportHeight] = createSignal(0);

    const [mediaByDay, setMediaByDay] = createSignal<Map<string, Message.message>>(new Map());
    const requestedMonths = new Set<string>();

    let scrollableContextRef: ScrollableContextValueOrUndefined;
    let scrollableHostRef: HTMLDivElement | undefined;
    let didInitialScroll = false;

    const minMonth = new Date(minDate);
    minMonth.setDate(1);
    minMonth.setHours(0, 0, 0, 0);

    const maxMonth = new Date(maxDate);
    maxMonth.setDate(1);
    maxMonth.setHours(0, 0, 0, 0);

    const timeInputs = opts.withTime ? createTimeInputs({
      listenerSetter,
      hours: initHours,
      minutes: initMinutes
    }) : undefined;
    const hoursValue = () => timeInputs?.hours() ?? padTime(initHours);
    const minutesValue = () => timeInputs?.minutes() ?? padTime(initMinutes);
    const pickedTime = () => timeOnDay(selectedDate(), +hoursValue() || 0, +minutesValue() || 0);

    const monthSections: MonthSection[] = (() => {
      const list: MonthSection[] = [];
      const cursor = new Date(minMonth);
      let runningOffset = 0;

      while(cursor <= maxMonth) {
        const cells = buildMonthCells(cursor);
        const rows = Math.ceil(cells.length / 7);
        const height =
          MONTH_LABEL_HEIGHT +
          WEEKDAY_HEIGHT +
          rows * CELL_HEIGHT +
          Math.max(0, rows - 1) * ROW_GAP;
        list.push({
          date: new Date(cursor),
          key: monthKey(cursor),
          cells,
          rows,
          height,
          offset: runningOffset
        });
        runningOffset += height;
        cursor.setMonth(cursor.getMonth() + 1);
        // * a day whose midnight the clocks skip starts at 01:00, and every one after it would too
        cursor.setHours(0, 0, 0, 0);
      }

      return list;
    })();

    function buildMonthCells(month: Date): CellModel[] {
      const cells: CellModel[] = [];
      const firstDate = new Date(month);
      firstDate.setHours(0, 0, 0, 0);
      const monthKeyStr = monthKey(firstDate);

      let leading = firstDate.getDay() - 1;
      if(leading === -1) leading = 6;

      for(let i = 0; i < leading; ++i) {
        cells.push({kind: 'spacer', key: `${monthKeyStr}-pre-${i}`});
      }

      const dayCursor = new Date(firstDate);
      do {
        cells.push({
          kind: 'day',
          date: new Date(dayCursor),
          timestamp: dayCursor.getTime(),
          disabled: dayCursor < minDate || dayCursor > maxDate
        });
        dayCursor.setDate(dayCursor.getDate() + 1);
        dayCursor.setHours(0, 0, 0, 0);
      } while(dayCursor.getDate() !== 1);

      const remainder = cells.length % 7;
      if(remainder) {
        for(let i = remainder; i < 7; ++i) {
          cells.push({kind: 'spacer', key: `${monthKeyStr}-post-${i}`});
        }
      }

      return cells;
    }

    const totalHeight = monthSections.length ?
      monthSections[monthSections.length - 1].offset + monthSections[monthSections.length - 1].height :
      0;

    const initialMonthIndex = Math.max(
      0,
      monthSections.findIndex((m) => m.key === monthKey(initDate))
    );

    const visibleSections = createMemo(() => {
      const top = scrollTop();
      const bottom = top + Math.max(viewportHeight(), CELL_HEIGHT * 6);
      const result: MonthSection[] = [];
      for(const section of monthSections) {
        const sectionBottom = section.offset + section.height;
        if(sectionBottom < top - SCROLL_BUFFER_PX) continue;
        if(section.offset > bottom + SCROLL_BUFFER_PX) break;
        result.push(section);
      }
      return result;
    });

    // The "currently focused" month — drives the popup title and the up/down
    // arrow targets. We match the section whose vertical span contains the
    // VIEWPORT CENTER (same heuristic tdesktop's CalendarBox uses).
    //
    // Using the viewport's TOP edge (offset + height > scrollTop + 1) breaks
    // at the bottom of the scroll: when the initial month is the last one, the
    // browser clamps scrollTop to (scrollHeight − clientHeight), which lands
    // INSIDE the second-to-last month — so the title would show that month and
    // the up arrow would skip ahead by two.
    const topMostSection = createMemo<MonthSection | undefined>(() => {
      if(!monthSections.length) return undefined;
      const top = scrollTop();
      const vh = viewportHeight();
      const probe = vh > 0 ? top + vh / 2 : top + 1;
      for(const m of monthSections) {
        if(m.offset + m.height > probe) return m;
      }
      return monthSections[monthSections.length - 1];
    });

    const isPrevDisabled = createMemo(() => {
      const top = topMostSection();
      return !top || top.key === monthSections[0]?.key;
    });
    const isNextDisabled = createMemo(() => {
      const top = topMostSection();
      return !top || top.key === monthSections[monthSections.length - 1]?.key;
    });

    function scrollToSection(section: MonthSection, smooth = true) {
      if(!scrollableHostRef) return;
      // The month strip follows scroll events. Scrollable's silent setter would move the viewport without updating the visible month.
      scrollableHostRef.scrollTo({
        top: section.offset,
        behavior: smooth ? smoothScrollBehavior() : 'auto'
      });
    }

    function onPrev() {
      const top = topMostSection();
      if(!top) return;
      const idx = monthSections.indexOf(top);
      if(idx > 0) scrollToSection(monthSections[idx - 1]);
    }

    function onNext() {
      const top = topMostSection();
      if(!top) return;
      const idx = monthSections.indexOf(top);
      if(idx < monthSections.length - 1) scrollToSection(monthSections[idx + 1]);
    }

    async function fetchMonthMedia(section: MonthSection) {
      if(!opts.peerId) return;
      if(requestedMonths.has(section.key)) return;

      requestedMonths.add(section.key);

      // The server returns messages at or before offset_date, so the month's request starts at the end of its last day.
      const lastDay = new Date(section.date);
      lastDay.setMonth(lastDay.getMonth() + 1);
      lastDay.setDate(0);
      lastDay.setHours(23, 59, 59, 999);

      try {
        const result = await rootScope.managers.appMessagesManager.getSearchResultsCalendar({
          peerId: opts.peerId,
          threadId: opts.threadId,
          filter: {_: opts.mediaFilter || 'inputMessagesFilterPhotoVideo'} as MessagesFilter,
          offsetDate: Math.floor(lastDay.getTime() / 1000)
        });

        if(!result.messages?.length) return;

        const next = new Map(mediaByDay());
        let added = 0;

        for(const message of result.messages) {
          if(message._ !== 'message') continue;
          if(!message.media) continue;

          const key = dayKeyFromTimestamp(message.date * 1000);
          if(!next.has(key)) {
            next.set(key, message);
            ++added;
          }
        }

        if(added) setMediaByDay(next);
      } catch(err) {
        requestedMonths.delete(section.key);
      }
    }

    createEffect(() => {
      if(!opts.peerId) return;
      const sections = visibleSections();
      for(const section of sections) {
        if(!requestedMonths.has(section.key)) {
          fetchMonthMedia(section);
        }
      }
    });

    const selectedDayCount = createMemo<number>(() => {
      const start = selectionStart();
      if(!start) return 0;
      const end = selectionEnd();
      if(!end) return 1;
      const ms = end.getTime() - start.getTime();
      return Math.round(ms / (24 * 60 * 60 * 1000)) + 1;
    });

    const monthTitleEl = createMemo<JSX.Element>(() => {
      if(multiSelectActive() && selectedDayCount() > 0) {
        return i18n('Calendar.SelectedDays', [selectedDayCount()]);
      }
      const section = topMostSection();
      const date = section ? section.date : initDate;
      return new I18n.IntlDateElement({
        date,
        options: {
          calendar: 'gregory',
          year: 'numeric',
          month: opts.withTime && mediaSizes.isMobile ? 'short' : 'long'
        }
      }).element;
    });

    // Resolved as plain strings so the same names can be inserted into every
    // month section. (HTMLElement nodes can only live in ONE place in the DOM,
    // so reusing IntlDateElement-created nodes would leave all but the last
    // section's weekday row visually empty.)
    const weekdayInfo: Array<{name: string, weekend: boolean}> = (() => {
      const cursor = new Date();
      const day = cursor.getDay();
      if(day !== 1) cursor.setHours(-24 * (day - 1));
      const out: Array<{name: string, weekend: boolean}> = [];
      for(let i = 0; i < 7; ++i) {
        out.push({
          name: new I18n.IntlDateElement({date: cursor, options: {weekday: 'narrow'}}).element.textContent,
          weekend: isWeekend(cursor)
        });
        cursor.setDate(cursor.getDate() + 1);
      }
      return out;
    })();

    const confirmColor = createMemo<'primary' | 'danger'>(() => {
      if(multiSelectActive() && opts.multiSelectAction?.isDanger) return 'danger';
      return 'primary';
    });

    const confirmLabel = createMemo<JSX.Element>(() => {
      if(multiSelectActive() && opts.multiSelectAction) {
        return i18n(opts.multiSelectAction.langKey);
      }
      if(opts.btnConfirmLangKey) return i18n(opts.btnConfirmLangKey);
      if(multiSelectActive() && selectedDayCount() > 0) {
        return i18n('Calendar.SelectedDays', [selectedDayCount()]);
      }
      if(!opts.withTime) return i18n('JumpToDate');

      let key: LangPackKey;
      const args: FormatterArguments = [];
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const sendDate = pickedTime();

      if(selectedDate().getTime() === today.getTime()) {
        key = opts.sendTodayLangKey ?? 'Schedule.SendToday';
      } else {
        key = opts.sendDateLangKey ?? 'Schedule.SendDate';
        // * in the calendar of the grid, which is Gregorian in every language
        const dateOptions: Intl.DateTimeFormatOptions = {calendar: 'gregory', month: 'short', day: 'numeric'};
        if(sendDate.getFullYear() !== today.getFullYear()) {
          dateOptions.year = 'numeric';
        }
        args.push(new I18n.IntlDateElement({date: sendDate, options: dateOptions}).element);
      }

      args.push(new I18n.IntlDateElement({
        date: sendDate,
        options: {minute: '2-digit', hour: '2-digit'}
      }).element);

      return i18n(key, args);
    });

    // A live clock so the minimum-time floor (the caption + the confirm guard)
    // tracks real time instead of freezing at the moment the popup opened — the
    // displayed "Minimum send time" would otherwise drift into the past. Minute
    // granularity (the caption is HH:MM, the bound is minute-bucketed), so the
    // dependent memos recompute at most once a minute, not every tick.
    const [nowMinute, setNowMinute] = createSignal(Math.floor(now() / MILLIS_IN_MINUTE));
    if(opts.minTimeDate) {
      const interval = setInterval(() => {
        const minute = Math.floor(now() / MILLIS_IN_MINUTE);
        if(minute !== nowMinute()) setNowMinute(minute);
      }, 1000);
      onCleanup(() => clearInterval(interval));
    }
    const effectiveMinTime = createMemo(() => {
      nowMinute();
      return opts.minTimeDate ?
        new Date(earliestSelectableMinuteMs(opts.minTimeDate.getTime(), now())) :
        new Date();
    });

    const isConfirmDisabled = createMemo(() => {
      if(multiSelectActive()) {
        if(opts.onPickRange) {
          return !selectionStart() || !selectionEnd();
        }
        return !selectionStart();
      }
      if(!opts.minTimeDate) return false;
      const minTime = effectiveMinTime();
      const sendDate = pickedTime();
      return sendDate.getTime() < now() ||
        (sendDate.valueOf() / MILLIS_IN_MINUTE | 0) < (minTime.valueOf() / MILLIS_IN_MINUTE | 0);
    });

    const isMinTimeCaptionVisible = createMemo(() => {
      if(!opts.minTimeDate) return true;
      const minTime = effectiveMinTime();
      const sendDate = pickedTime();
      return isSameDay(sendDate, minTime);
    });

    function onCellClick(cell: CellModel) {
      if(cell.kind !== 'day') return;
      if(cell.disabled) return;

      if(multiSelectActive()) {
        batch(() => {
          const start = selectionStart();
          const end = selectionEnd();
          if(!start || (start && end)) {
            setSelectionStart(cell.date);
            setSelectionEnd(null);
          } else {
            if(cell.date < start) {
              setSelectionStart(cell.date);
              setSelectionEnd(start);
            } else {
              setSelectionEnd(cell.date);
            }
          }
          setSelectedDate(cell.date);
        });
        return;
      }

      setSelectedDate(cell.date);
    }

    async function onConfirm() {
      if(multiSelectActive()) {
        const start = selectionStart();
        if(!start) return;

        if(opts.multiSelectAction) {
          const end = selectionEnd() || start;
          const from = new Date(start);
          from.setHours(0, 0, 0, 0);
          const to = new Date(end);
          to.setHours(23, 59, 59, 999);
          // Awaited so the footer button stays disabled while the (potentially
          // async) action runs. The return value is intentionally discarded —
          // PopupElement.Button.handleClick treats anything not literally
          // `false` as success and hides the popup.
          await opts.multiSelectAction.callback(from.getTime() / 1000 | 0, to.getTime() / 1000 | 0);
          return;
        }

        if(opts.onPickRange) {
          const end = selectionEnd();
          if(!end) return;
          const from = new Date(start);
          from.setHours(0, 0, 0, 0);
          const to = new Date(end);
          to.setHours(23, 59, 59, 999);
          return opts.onPickRange(from.getTime() / 1000 | 0, to.getTime() / 1000 | 0);
        }

        return opts.onPick(start.getTime() / 1000 | 0);
      }

      const date = opts.withTime ? pickedTime() : selectedDate();
      return opts.onPick(date.getTime() / 1000 | 0);
    }

    function onDanger() {
      if(opts.btnDangerLangKey) {
        opts.onPick(undefined);
      }
    }

    const onScroll = () => {
      if(!scrollableContextRef) return;
      setScrollTop(scrollableContextRef.scrollPosition);
    };

    onMount(() => {
      queueMicrotask(() => {
        if(scrollableContextRef) {
          setViewportHeight(scrollableContextRef.clientSize);
        }
        if(!didInitialScroll && scrollableHostRef && monthSections[initialMonthIndex]) {
          didInitialScroll = true;
          scrollableHostRef.scrollTop = monthSections[initialMonthIndex].offset;
          // setScrollTop manually because scrollTop assignment may not fire onScroll
          // synchronously in all browsers.
          if(scrollableContextRef) setScrollTop(scrollableContextRef.scrollPosition);
        }
      });
    });

    onCleanup(() => {
      listenerSetter.removeAll();
    });

    function isCellSelected(cell: CellModel & {kind: 'day'}): boolean {
      if(multiSelectActive()) {
        const start = selectionStart();
        if(!start) return false;
        if(cell.date.getTime() === start.getTime()) return true;
        const end = selectionEnd();
        if(end && cell.date.getTime() === end.getTime()) return true;
        return false;
      }
      return cell.timestamp === selectedDate().getTime();
    }

    function isCellInRange(cell: CellModel & {kind: 'day'}): boolean {
      if(!multiSelectActive()) return false;
      const start = selectionStart();
      const end = selectionEnd();
      if(!start || !end) return false;
      return cell.date >= start && cell.date <= end;
    }

    function isCellRangeEdgeLeft(cell: CellModel & {kind: 'day'}, idx: number, cells: CellModel[]): boolean {
      if(!isCellInRange(cell)) return false;
      if(idx % 7 === 0) return true;
      const prev = cells[idx - 1];
      if(!prev || prev.kind !== 'day') return true;
      return !isCellInRange(prev);
    }

    function isCellRangeEdgeRight(cell: CellModel & {kind: 'day'}, idx: number, cells: CellModel[]): boolean {
      if(!isCellInRange(cell)) return false;
      if(idx % 7 === 6) return true;
      const next = cells[idx + 1];
      if(!next || next.kind !== 'day') return true;
      return !isCellInRange(next);
    }

    function isCellRangeStart(cell: CellModel & {kind: 'day'}): boolean {
      if(!multiSelectActive()) return false;
      const start = selectionStart();
      const end = selectionEnd();
      return !!(start && end && cell.date.getTime() === start.getTime());
    }

    function isCellRangeEnd(cell: CellModel & {kind: 'day'}): boolean {
      if(!multiSelectActive()) return false;
      const start = selectionStart();
      const end = selectionEnd();
      return !!(start && end && cell.date.getTime() === end.getTime());
    }

    function getCellMedia(cell: CellModel & {kind: 'day'}) {
      return mediaByDay().get(dayKey(cell.date));
    }

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>
            {monthTitleEl()}
          </PopupElement.Title>
          <div class="date-picker-controls">
            <Show when={opts.headerActions}>
              {opts.headerActions?.()}
            </Show>
            <Show when={showMultiSelectToggle}>
              <ButtonIconTsx
                icon="select"
                class={classNames('date-picker-multiselect', 'primary', multiSelectActive() && 'is-active')}
                noRipple
                aria-label={I18n.format('Message.Context.Select', true)}
                aria-pressed={multiSelectActive()}
                onClick={toggleMultiSelect}
              />
            </Show>
            <ButtonIconTsx
              icon="up"
              class={classNames('date-picker-prev', 'primary')}
              aria-label={I18n.format('AccDescr.PreviousMonth', true)}
              noRipple
              disabled={isPrevDisabled()}
              onClick={onPrev}
            />
            <ButtonIconTsx
              icon="down"
              class={classNames('date-picker-next', 'primary')}
              aria-label={I18n.format('AccDescr.NextMonth', true)}
              noRipple
              disabled={isNextDisabled()}
              onClick={onNext}
            />
          </div>
        </PopupElement.Header>

        <PopupElement.Scrollable
          class="date-picker-scrollable"
          ref={(el) => scrollableHostRef = el}
          contextRef={(ctx) => scrollableContextRef = ctx}
          onScroll={onScroll}
        >
          <div class="date-picker-months" style={{height: totalHeight + 'px'}}>
            <For each={visibleSections()}>{(section) => (
              <div
                class="date-picker-month-section"
                style={{transform: `translateY(${section.offset}px)`, height: section.height + 'px'}}
              >
                <div class="date-picker-month-label">
                  {new I18n.IntlDateElement({
                    date: section.date,
                    options: {calendar: 'gregory', year: 'numeric', month: 'long'}
                  }).element}
                </div>
                <div class="date-picker-weekdays">
                  <For each={weekdayInfo}>{(info) => (
                    <div class={classNames('date-picker-weekday', info.weekend && 'danger')}>{info.name}</div>
                  )}</For>
                </div>
                <div class="date-picker-month-grid">
                  <For each={section.cells}>{(cell, index) => {
                    if(cell.kind === 'spacer') {
                      return <div class="date-picker-spacer" />;
                    }

                    const media = createMemo(() => getCellMedia(cell));
                    const selected = createMemo(() => isCellSelected(cell));
                    const inRange = createMemo(() => isCellInRange(cell));
                    const edgeLeft = createMemo(() => isCellRangeEdgeLeft(cell, index(), section.cells));
                    const edgeRight = createMemo(() => isCellRangeEdgeRight(cell, index(), section.cells));
                    const rangeStart = createMemo(() => isCellRangeStart(cell));
                    const rangeEnd = createMemo(() => isCellRangeEnd(cell));
                    const cellWeekend = isWeekend(cell.date);

                    return (
                      <button
                        class={classNames(
                          'btn-icon',
                          'date-picker-month-date',
                          selected() && 'active',
                          inRange() && 'in-range',
                          edgeLeft() && 'range-edge-left',
                          edgeRight() && 'range-edge-right',
                          rangeStart() && 'range-start',
                          rangeEnd() && 'range-end',
                          media() && 'with-media',
                          // .danger uses !important globally — only apply when
                          // it won't fight selection/range colors.
                          cellWeekend && !selected() && !inRange() && 'danger'
                        )}
                        disabled={cell.disabled}
                        onClick={() => onCellClick(cell)}
                      >
                        <Show when={media()}>
                          {(message) => <DayMediaThumb message={message()} size={CELL_HEIGHT} />}
                        </Show>
                        <span class="date-picker-day-num">{cell.date.getDate()}</span>
                      </button>
                    );
                  }}</For>
                </div>
              </div>
            )}</For>
          </div>
        </PopupElement.Scrollable>

        <Show when={timeInputs} keyed>
          {(inputs) => (
            <div class="date-picker-time">
              {inputs.hoursInputField.container}
              <div class="date-picker-time-delimiter">:</div>
              {inputs.minutesInputField.container}
            </div>
          )}
        </Show>

        <Show when={opts.minTimeDate}>
          <div class={classNames(
            suggestPostStyles.Caption,
            suggestPostStyles.center,
            !isMinTimeCaptionVisible() && 'hide'
          )}>
            {i18n(opts.minSendDateLangKey ?? 'SuggestedPosts.PublishingTime.MinSendTime', [formatTime(effectiveMinTime())])}
          </div>
        </Show>

        <Show when={opts.bodyAfter}>
          {opts.bodyAfter?.()}
        </Show>

        <PopupElement.Footer>
          <PopupElement.FooterButton
            color={confirmColor()}
            class={classNames(opts.btnConfirmLangKey && 'text-uppercase')}
            disabled={isConfirmDisabled()}
            callback={onConfirm}
          >
            {confirmLabel()}
          </PopupElement.FooterButton>

          <Show when={opts.footerAfter}>
            {opts.footerAfter?.()}
          </Show>

          <Show when={opts.btnDangerLangKey}>
            <PopupElement.FooterButton
              color="danger"
              class="popup-schedule-secondary text-uppercase"
              langKey={opts.btnDangerLangKey}
              callback={onDanger}
            />
          </Show>
        </PopupElement.Footer>
      </>
    );
  }

  createPopup(() => (
    <PopupElement
      class="popup-schedule popup-date-picker"
      closable
      kind={DATE_PICKER_POPUP_KIND}
      old
    >
      <Inner />
    </PopupElement>
  ));
}

type ScrollableContextValueOrUndefined = ScrollableContextValue | undefined;

function DayMediaThumb(props: {message: Message.message, size: number}) {
  let containerRef: HTMLDivElement;
  const middleware = createMiddleware().get();

  onMount(() => {
    wrapReplyMedia({
      message: props.message,
      mediaEl: containerRef,
      size: props.size,
      middleware
    });
  });

  return <div ref={(el) => containerRef = el} class="date-picker-cell-photo" />;
}
