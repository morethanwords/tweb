import {JSX} from 'solid-js';
import Row from '@components/rowTsx';
import classNames from '@helpers/string/classNames';
import styles from '@components/sidebarLeft/tabs/sessionDetails.module.scss';

const EMPTY_VALUE = '—';

export default function SessionInfoRow(props: {
  label: JSX.Element,
  value: JSX.Element,
  valueClass?: string
}) {
  return (
    <Row>
      <Row.Title
        titleRight={props.value || EMPTY_VALUE}
        titleRightClass={classNames('text-overflow-no-wrap', props.valueClass || styles.value)}
        titleRightSecondary
      >
        {props.label}
      </Row.Title>
    </Row>
  );
}
