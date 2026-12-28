import {ComponentProps, createUniqueId, For, JSX, Show} from 'solid-js';
import {i18n, LangPackKey} from '@lib/langPack';
import RadioFieldTsx from '@components/radioFieldTsx';
import Row from '@components/rowTsx';

export type RadioFormTsxValue<T extends number | string = number | string> = {
  checked?: boolean,
  langPackKey?: LangPackKey,
  subtitle?: JSX.Element,
  text?: string,
  textElement?: HTMLElement | DocumentFragment,
  value: T,
  contextMenu?: ComponentProps<typeof Row>['contextMenu']
};

export default function RadioFormTsx<T extends number | string>(props: {
  disabled?: boolean,
  /** the id of what names the choice, a section's title */
  labelledBy?: string,
  name?: string,
  onChange: (value: T, event: Event) => void,
  selected?: T,
  values: RadioFormTsxValue<T>[]
}) {
  const name = props.name || createUniqueId();

  const rows = () => (
    <For each={props.values}>{(item) => (
      <Row disabled={props.disabled}>
        <Row.RadioField>
          <RadioFieldTsx
            class="disable-hover"
            checked={props.selected === undefined ? item.checked : props.selected === item.value}
            disabled={props.disabled}
            name={name}
            value={String(item.value)}
            onChange={(checked, event) => checked && props.onChange(item.value, event)}
          />
        </Row.RadioField>
        <Row.Title>
          {item.langPackKey ? i18n(item.langPackKey) : item.textElement ?? item.text}
        </Row.Title>
        <Show when={item.subtitle !== undefined}>
          <Row.Subtitle>{item.subtitle}</Row.Subtitle>
        </Show>
      </Row>
    )}</For>
  );

  // * a form may not be a radiogroup
  return (
    <form>
      {props.labelledBy ? <div role="radiogroup" aria-labelledby={props.labelledBy}>{rows()}</div> : rows()}
    </form>
  );
}
