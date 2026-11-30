import {For, splitProps} from 'solid-js';
import {Dynamic} from 'solid-js/web';
import {getSlotComponents, SlotMap, SlotName} from '@/plugins/sdk/hooks';

/**
 * Renders whatever plugins registered for `name`. Renders nothing when no
 * plugin did, so dropping it into core JSX changes nothing on its own.
 */
export default function PluginSlot<K extends SlotName>(props: {name: K} & Partial<SlotMap[K]>) {
  const [local, rest] = splitProps(props, ['name']);
  const components = getSlotComponents(local.name);
  return (
    <For each={components()}>
      {(component) => <Dynamic component={component} {...(rest as any)} />}
    </For>
  );
}
