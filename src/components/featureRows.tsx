import {For, JSX} from 'solid-js';
import Row from '@components/rowTsx';
import classNames from '@helpers/string/classNames';

import styles from '@components/featureRows.module.scss';

export type FeatureRow = {
  icon: Icon,
  iconElement?: () => JSX.Element,
  title: JSX.Element,
  subtitle: JSX.Element
};

export default function FeatureRows(props: {
  rows: FeatureRow[]
}) {
  return (
    <For each={props.rows}>{(row) => (
      <Row class={/* @once */ styles.row}>
        <Row.Icon class={/* @once */ classNames('primary', styles.icon)} icon={row.icon} noBackground>
          {row.iconElement?.()}
        </Row.Icon>
        <Row.Title class="text-bold">{row.title}</Row.Title>
        <Row.Subtitle class={/* @once */ styles.subtitle}>{row.subtitle}</Row.Subtitle>
      </Row>
    )}</For>
  );
}
