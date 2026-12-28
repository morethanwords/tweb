import {formatFullSentTime, earliestSelectableMinuteMs, MILLIS_IN_MINUTE, timeOnDay} from '@helpers/date';
import {I18nTsx} from '@helpers/solid/i18n';
import {LangPackKey} from '@lib/langPack';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {IconTsx} from '@components/iconTsx';
import SimpleFormField from '@components/simpleFormField';
import styles from '@components/chat/suggestPostPopup/commonStyles.module.scss';
import showDatePickerPopup from '@components/popups/datePicker';
import {oneMonthInSeconds} from '@lib/constants';
import {useAppConfig} from '@stores/appState';
import {getServerTimeMs} from '@stores/serverTime';


type Props = {
  value: number;
  onChange: (value: number | undefined) => void;
  noTimeLangKey: LangPackKey;
};

const PUBLISH_MIN_DELAY_MINUTES = 10;

const PublishTimeField = (props: Props) => {
  const onContainerClick = () => {
    // * the time picked goes to the server as it is, a date of the server's: the earliest is by its clock, the minute
    // * the picker rounds it to - and one it can give back: where the clocks go back an hour, it gives back the first of
    // * the two, so in the second the earliest is the hour after it
    const now = getServerTimeMs();
    const minTimeDate = new Date(earliestSelectableMinuteMs(now + PUBLISH_MIN_DELAY_MINUTES * MILLIS_IN_MINUTE, now));
    while(timeOnDay(minTimeDate, minTimeDate.getHours(), minTimeDate.getMinutes()).getTime() < minTimeDate.getTime()) {
      minTimeDate.setTime(minTimeDate.getTime() + MILLIS_IN_MINUTE);
    }

    const minDate = new Date(minTimeDate);
    minDate.setHours(0, 0, 0, 0);

    // * the picker bounds days, not times: the last one is the last that is allowed to its end
    const maxDate = new Date(now + (useAppConfig().stars_suggested_post_future_max ?? oneMonthInSeconds) * 1000);
    maxDate.setDate(maxDate.getDate() - 1);

    showDatePickerPopup({
      initDate: new Date(minTimeDate),
      minDate,
      maxDate,
      minTimeDate,
      now: getServerTimeMs,
      withTime: true,
      onPick: (timestamp) => {
        props.onChange(timestamp);
      }
    });
  };

  const onCrossClick = (event: MouseEvent) => {
    event.stopPropagation();
    props.onChange(undefined);
  };

  return (
    <SimpleFormField
      clickable
      withEndButtonIcon={!!props.value}
      onClick={onContainerClick}
    >
      <SimpleFormField.InputStub>
        {props.value ?
          <span>{formatFullSentTime(props.value)}</span> :
          <I18nTsx key={props.noTimeLangKey} />
        }
      </SimpleFormField.InputStub>
      <SimpleFormField.Label active>
        <I18nTsx key='SuggestedPosts.PublishingTime.Label' />
      </SimpleFormField.Label>
      <SimpleFormField.SideContent last>
        {props.value ?
          <ButtonIconTsx icon='cross' tabIndex={-1} onClick={onCrossClick} /> :
          <IconTsx class={styles.Icon} icon='down' />
        }
      </SimpleFormField.SideContent>
    </SimpleFormField>
  )
};

export default PublishTimeField;
