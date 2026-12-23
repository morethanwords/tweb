import {Accessor, For} from 'solid-js';
import createArray from '@helpers/array/createArray';
import classNames from '@helpers/string/classNames';
import I18n from '@lib/langPack';
import styles from '@components/call/callQuality.module.scss';
import {CALL_SIGNAL_BARS_COUNT} from '@lib/calls/constants';

const BARS = createArray(CALL_SIGNAL_BARS_COUNT, 0, (_: number, index: number) => index + 1);

// Invoke under a reactive owner so the imperative panel disposes the bars' effects with the panel.
export default function createCallSignalBars(bars: Accessor<number | undefined>) {
  return (
    <span
      class={styles.bars}
      // * a level drawn as a bar chart, which is not mirrored: the bars rise to the right in RTL too
      dir="ltr"
      role="img"
      aria-label={I18n.format('AccDescr.CallSignalStrength', true, [bars() ?? 0, CALL_SIGNAL_BARS_COUNT])}
      hidden={bars() === undefined}
    >
      <For each={BARS}>{(index) => (
        <span class={classNames(styles.bar, index <= (bars() ?? 0) && styles.isActive)} />
      )}</For>
    </span>
  ) as HTMLElement;
}
