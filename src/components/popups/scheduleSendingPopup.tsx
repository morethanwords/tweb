import {createSignal, Show} from 'solid-js';
import showDatePickerPopup from '@components/popups/datePicker';
import PopupElement from '@components/popups/indexTsx';
import Button from '@components/buttonTsx';
import Row from '@components/rowTsx';
import InlineSelect from '@components/sidebarLeft/tabs/passcodeLock/inlineSelect';
import {IconTsx} from '@components/iconTsx';
import I18n, {i18n} from '@lib/langPack';
import {hideToast, toastNew} from '@components/toast';
import {MILLIS_IN_MINUTE} from '@helpers/date';
import anchorCallback from '@helpers/dom/anchorCallback';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import {getPickedTimeOffset, getServerTime, getServerTimeOffset} from '@stores/serverTime';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const DAY = 86400;
const REPEAT_OPTIONS: {value: number, label: () => HTMLElement}[] = [
  {value: 0, label: () => i18n('Never')},
  {value: DAY, label: () => i18n('Schedule.Repeat.Daily')},
  {value: 7 * DAY, label: () => i18n('Schedule.Repeat.Weekly')},
  {value: 14 * DAY, label: () => i18n('Schedule.Repeat.Biweekly')},
  {value: 30 * DAY, label: () => i18n('Schedule.Repeat.Monthly')},
  {value: 91 * DAY, label: () => i18n('Schedule.Repeat.Every3Months')},
  {value: 182 * DAY, label: () => i18n('Schedule.Repeat.Every6Months')},
  {value: 365 * DAY, label: () => i18n('Schedule.Repeat.Yearly')}
];

const SCHEDULE_MIN_SECONDS = 10;

/** `timestamp` is the server's, as in `ScheduleSendingPopupOptions['onPick']` */
export function refuseScheduleTimeInPast(timestamp: number) {
  if(timestamp === SEND_WHEN_ONLINE_TIMESTAMP || timestamp > getServerTime() + SCHEDULE_MIN_SECONDS) {
    return false;
  }

  toastNew({langPackKey: 'Schedule.TimeInPast'});
  return true;
}

export type ScheduleSendingPopupOptions = {
  initDate?: Date,
  addMinutes?: boolean,
  initRepeatPeriod?: number,
  initSilent?: boolean,
  canSendSilently?: boolean,
  canSendWhenOnline?: boolean,
  /** `timestamp` is by the server's clock, ready to be sent; `initDate` is by the device's, as a kept message's date */
  onPick: (timestamp: number, repeatPeriod: number | undefined, silent: boolean) => void
};

export default function showScheduleSendingPopup(opts: ScheduleSendingPopupOptions): void {
  // Plain mutable variable rather than a Solid signal — we only need to read
  // it once at confirm time, and the RepeatRow component owns the reactive
  // state internally for its own UI.
  let selectedRepeatPeriod = opts.initRepeatPeriod || 0;
  let selectedSilent = !!opts.initSilent;

  // * what the picked time's offset leaves out. The nearest minute, as the offset may have moved by a second since the message was saved: a kept 14:30, a second short, would open as 14:29
  const initShift = getServerTimeOffset() - getPickedTimeOffset();

  showDatePickerPopup({
    initDate: opts.initDate ? new Date(Math.round((opts.initDate.getTime() / 1000 + initShift) / 60) * MILLIS_IN_MINUTE) : new Date(),
    addMinutes: opts.addMinutes ?? (opts.initDate === undefined),
    minDate: new Date(),
    withTime: true,
    onPick: (deviceTimestamp) => {
      const timestamp = deviceTimestamp + getPickedTimeOffset();
      if(refuseScheduleTimeInPast(timestamp)) {
        return false;
      }

      opts.onPick(timestamp, selectedRepeatPeriod || undefined, selectedSilent);
    },
    headerActions: opts.canSendSilently === false ? undefined : () => (
      <SilentToggle
        initValue={selectedSilent}
        onChange={(value) => selectedSilent = value}
      />
    ),
    bodyAfter: () => (
      <RepeatRow
        initValue={opts.initRepeatPeriod || 0}
        onChange={(v) => selectedRepeatPeriod = v}
      />
    ),
    footerAfter: opts.canSendWhenOnline ? () => (
      <PopupElement.FooterButton
        color="secondary"
        class="popup-schedule-secondary"
        langKey="Schedule.SendWhenOnline"
        callback={() => opts.onPick(SEND_WHEN_ONLINE_TIMESTAMP, undefined, selectedSilent)}
      />
    ) : undefined
  });
}

function SilentToggle(props: {initValue: boolean, onChange: (value: boolean) => void}) {
  const [silent, setSilent] = createSignal(props.initValue);

  const onClick = () => {
    const value = !silent();
    setSilent(value);
    props.onChange(value);
  };

  return (
    <Button.Icon
      icon={silent() ? 'mute' : 'unmute'}
      class="date-picker-silent primary"
      tabIndex={0}
      aria-pressed={silent()}
      aria-label={I18n.format('Chat.Send.WithoutSound', true)}
      on:keydown={(event) => {
        if(event.key === 'Enter') event.stopPropagation();
      }}
      onClick={onClick}
    />
  );
}

function RepeatRow(props: {initValue: number, onChange: (value: number) => void}) {
  const [value, setValue] = createSignal(props.initValue);
  const [selectOpen, setSelectOpen] = createSignal(false);
  let rowEl!: HTMLElement;

  function onClick() {
    if(!rootScope.premium) {
      toastNew({
        langPackKey: 'Schedule.Repeat.PremiumRequired',
        langPackArguments: [
          anchorCallback(() => {
            hideToast();
            hotReloadGuard.showPremiumPopup();
          })
        ]
      });
      return;
    }
    setSelectOpen((v) => !v);
  }

  return (
    <Row
      ref={rowEl}
      clickable={onClick}
      class="popup-schedule-repeat"
    >
      <Row.Title>{i18n('Schedule.Repeat')}</Row.Title>
      <Row.RightContent>
        <InlineSelect
          value={value()}
          onChange={(next: number) => {
            setValue(next);
            props.onChange(next);
            setSelectOpen(false);
          }}
          options={REPEAT_OPTIONS}
          parent={rowEl}
          isOpen={selectOpen()}
          onClose={() => setSelectOpen(false)}
        />
        <Show when={!rootScope.premium}>
          <IconTsx icon="premium_lock" class="primary" />
        </Show>
      </Row.RightContent>
    </Row>
  );
}
