import {AutoHeight} from '@components/autoHeight';
import Animated, {GrowHeightReveal} from '@helpers/solid/animations';
import {createMemo, JSX, Show} from 'solid-js';

export default function CrossfadeBlock<T>(props: {
  value: T | undefined,
  class?: string,
  children: (value: T) => JSX.Element
}) {
  const shown = createMemo<T>((previous) => props.value || previous);

  return (
    <GrowHeightReveal when={props.value} class={props.class}>
      <AutoHeight>
        <div class="crossfade-block">
          <Animated type="cross-fade" noItemClass itemClass="crossfade-block-item">
            <Show keyed when={shown()}>{(value) => props.children(value)}</Show>
          </Animated>
        </div>
      </AutoHeight>
    </GrowHeightReveal>
  );
}
