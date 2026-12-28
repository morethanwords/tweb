import confirmA11yRestart from '@components/a11yRestart';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import Row from '@components/rowTsx';
import Modes from '@config/modes';
import {i18n, LangPackKey} from '@lib/langPack';

export default function A11yToggle(props: {
  /** Named by the tab itself: the settings search index reads a tab's rows from its own file */
  title: LangPackKey,
  checked: boolean,
  onChange: (on: boolean) => void,
  /** The restart applies more than this switch */
  hasOtherChanges?: boolean,
  onRestart: () => void
}) {
  let input: HTMLInputElement;

  const onChange = (on: boolean) => {
    props.onChange(on);
    if(on === Modes.a11y) return;
    confirmA11yRestart(on, input, props.hasOtherChanges).then(() => props.onRestart(), () => props.onChange(Modes.a11y));
  };

  return (
    <Row>
      <Row.CheckboxFieldToggle>
        <CheckboxFieldTsx
          toggle
          checked={props.checked}
          ref={(checkboxField) => input = checkboxField.input}
          onChange={onChange}
        />
      </Row.CheckboxFieldToggle>
      <Row.Title>{i18n(props.title)}</Row.Title>
      <Row.Subtitle>{i18n('Experimental.A11y.Subtitle')}</Row.Subtitle>
    </Row>
  );
}
