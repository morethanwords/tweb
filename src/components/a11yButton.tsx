import {JSX, splitProps} from 'solid-js';
import {Dynamic} from 'solid-js/web';
import RippleElement from '@components/rippleElement';
import Modes from '@config/modes';

/** A native `<button>` only with the a11y layer (`?a11y=1`), else the element it was before (`as`); `disabled` counts only with the layer too */
export default function A11yButton(props: JSX.HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'span' | 'a',
  disabled?: boolean,
  ripple?: boolean
}) {
  const [local, rest] = splitProps(props, ['as', 'disabled', 'ripple']);
  const component = Modes.a11y ? 'button' : local.as || 'div';
  const type = Modes.a11y ? 'button' : undefined;
  return local.ripple ? (
    <RippleElement {...rest} component={component} type={type} disabled={Modes.a11y ? local.disabled : undefined} />
  ) : (
    <Dynamic {...rest} component={component} type={type} disabled={Modes.a11y ? local.disabled : undefined} />
  );
}
