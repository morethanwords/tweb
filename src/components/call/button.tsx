import {createUniqueId, JSX} from 'solid-js';
import {i18n, LangPackKey} from '@lib/langPack';
import classNames from '@helpers/string/classNames';
import Icon from '@components/icon';
import ripple from '@components/ripple';

export function setCallButtonLabel(button: HTMLButtonElement, key: LangPackKey) {
  const label = i18n(key).textContent;
  button.setAttribute('aria-label', label);
  button.title = label;
}

export default function CallButton(props: {
  class: string,
  label: LangPackKey,
  icon?: Icon,
  color?: 'red' | 'green',
  active?: boolean,
  pressed?: boolean,
  disabled?: boolean,
  busy?: boolean,
  noRipple?: boolean,
  buttonClass?: string,
  containerClass?: string,
  onClick: () => void,
  ref?: (button: HTMLButtonElement) => void,
  children?: JSX.Element
}) {
  const labelId = createUniqueId();
  const isDisabled = () => !!(props.disabled || props.busy);
  const buttonClassName = props.class + '-button';
  // read once, the state goes through classList: a reactive `class` would wipe the one ripple adds
  const buttonClassNames = classNames(
    buttonClassName,
    'call-button',
    'rp-overflow',
    props.color && buttonClassName + '-' + props.color,
    props.buttonClass
  );

  let button: HTMLButtonElement;
  const element = (
    <div class={classNames(
      'call-button-container',
      buttonClassName + '-container',
      props.containerClass,
      isDisabled() && 'btn-disabled'
    )}>
      <button
        ref={(element) => {
          button = element;
          props.ref?.(element);
        }}
        type="button"
        class={buttonClassNames}
        classList={{active: !!props.active}}
        disabled={isDisabled()}
        aria-busy={props.busy ? 'true' : undefined}
        aria-pressed={props.pressed === undefined ? undefined : (props.pressed ? 'true' : 'false')}
        aria-labelledby={labelId}
        // A native click: a keyboard-generated activation emits no `mousedown`,
        // which attachClickEvent listens for on touch-capable devices.
        onClick={() => props.onClick()}
      >
        {props.icon && Icon(props.icon)}
        {props.children}
      </button>
      <span id={labelId} class={classNames('call-button-text', buttonClassName + '-text')}>
        {i18n(props.label)}
      </span>
    </div>
  );

  // once the element has its classes, or they would replace the one ripple adds
  ripple(button, () => !props.noRipple);
  return element;
}
