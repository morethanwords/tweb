import {Accessor, createContext, createSignal, JSX, onCleanup, Ref, useContext} from 'solid-js';
import {render} from 'solid-js/web';
import classNames from '@helpers/string/classNames';
import ripple from '@components/ripple';
import Button from '@components/buttonTsx';
import RippleElement from '@components/rippleElement';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';

const BASE = 'pinned-container';

type PlateContextValue = {
  modifier: string
};

const PlateContext = createContext<PlateContextValue>();
const PlateBodyContext = createContext(false);

const useModifier = () => useContext(PlateContext)!.modifier;
const baseCls = (suffix: string) => `${BASE}-${suffix}`;
const modCls = (modifier: string, suffix: string) => `pinned-${modifier}-${suffix}`;

const TopbarPlate = (props: {
  modifier: string,
  hidden?: boolean,
  class?: string,
  ref?: Ref<HTMLDivElement>,
  onClick?: () => void,
  children: JSX.Element
}) => {
  return (
    <PlateContext.Provider value={{modifier: props.modifier}}>
      <div
        ref={props.ref}
        class={classNames(
          BASE,
          `pinned-${props.modifier}`,
          props.hidden && 'hide',
          props.onClick && 'cursor-pointer',
          props.class
        )}
        onClick={props.onClick}
      >
        {props.children}
      </div>
    </PlateContext.Provider>
  );
};

TopbarPlate.Body = (props: {
  ref?: Ref<HTMLDivElement>,
  noRipple?: boolean,
  class?: string,
  onClick?: (e: MouseEvent) => void,
  children: JSX.Element
}) => {
  const modifier = useModifier();
  return (
    <PlateBodyContext.Provider value={!!props.onClick}>
    <RippleElement
      component="div"
      noRipple={props.noRipple}
      class={classNames(baseCls('wrapper'), modCls(modifier, 'wrapper'), props.class)}
      onClick={props.onClick}
    >
      {props.children}
    </RippleElement>
    </PlateBodyContext.Provider>
  );
};

TopbarPlate.Content = (props: {
  class?: string,
  children: JSX.Element,
  ripple?: boolean,
  clickable?: boolean,
  disabled?: boolean
}) => {
  const modifier = useModifier();
  const clickable = Modes.a11y && (props.clickable ?? useContext(PlateBodyContext));
  return (
    <RippleElement
      component={clickable ? 'button' : 'div'}
      type={clickable ? 'button' : undefined}
      disabled={Modes.a11y ? props.disabled : undefined}
      noRipple={!props.ripple}
      class={classNames(baseCls('content'), modCls(modifier, 'content'), props.class)}
    >
      {props.children}
    </RippleElement>
  );
};

TopbarPlate.Title = (props: {
  class?: string,
  dir?: 'auto',
  children: JSX.Element
}) => {
  const modifier = useModifier();
  return (
    <div dir={props.dir} class={classNames(baseCls('title'), modCls(modifier, 'title'), props.class)}>
      {props.children}
    </div>
  );
};

TopbarPlate.Subtitle = (props: {
  class?: string,
  children: JSX.Element
}) => {
  const modifier = useModifier();
  return (
    <div class={classNames(baseCls('subtitle'), modCls(modifier, 'subtitle'), props.class)}>
      {props.children}
    </div>
  );
};

TopbarPlate.CloseButton = (props: {
  onClick?: (e: MouseEvent) => void,
  class?: string,
  ref?: Ref<HTMLElement>
}) => {
  const modifier = useModifier();
  return (
    <Button.Icon
      ref={props.ref}
      icon="close"
      class={classNames(baseCls('close'), modCls(modifier, 'close'), props.class)}
      onClick={props.onClick}
      noRipple
    />
  );
};

TopbarPlate.ActionButton = (props: {
  leaving?: boolean,
  as?: 'button' | 'a',
  class?: string,
  onClick?: (e: MouseEvent) => void,
  ref?: Ref<HTMLElement>,
  children: JSX.Element
}) => {
  const modifier = useModifier();
  const className = () => classNames(
    baseCls('action-button'),
    modCls(modifier, 'action-button'),
    'text-overflow-no-wrap',
    props.leaving && 'is-leaving',
    props.class
  );
  return props.as === 'a' ?
    <a
      ref={props.ref as Ref<HTMLAnchorElement>}
      class={className()}
      role="button"
      tabindex={Modes.a11y ? 0 : undefined}
      onKeyDown={buttonKeyDown}
      onClick={props.onClick}
    >
      {props.children}
    </a> :
    <button
      ref={props.ref as Ref<HTMLButtonElement>}
      class={className()}
      onClick={props.onClick}
    >
      {props.children}
    </button>;
};

TopbarPlate.PrimaryButton = (props: {
  onClick: () => void,
  children: JSX.Element,
  class?: string,
  danger?: boolean,
  quiet?: boolean,
  ref?: Ref<HTMLElement>
}) => {
  const modifier = useModifier();
  return (
    <Button
      ref={props.ref}
      class={classNames(
        baseCls('primary-button'),
        modCls(modifier, 'primary-button'),
        props.danger && 'btn-primary btn-transparent danger',
        props.quiet && 'btn-primary btn-transparent',
        props.class
      )}
      primaryTransparent={!props.danger && !props.quiet}
      onClick={props.onClick}
    >
      {props.children}
    </Button>
  );
};

export default TopbarPlate;

export type TopbarPlateController = {
  container: HTMLElement,
  height: number | 'auto',
  hidden: Accessor<boolean>,
  setHidden: (hidden: boolean) => void,
  isVisible: () => boolean,
  destroy: () => void
};

export type CreateTopbarPlateOptions = {
  modifier: string,
  height: number | 'auto',
  initiallyHidden?: boolean,
  // Pass extra classes through this accessor so the plate's reactive class binding preserves them.
  class?: Accessor<string>,
  // A press anywhere on the plate, the action button in it included: that one needs no handler of its own.
  onClick?: () => void,
  onVisibilityChange?: (visible: boolean) => void,
  render: (api: {
    hidden: Accessor<boolean>,
    setHidden: (hidden: boolean) => void
  }) => JSX.Element
};

export const createTopbarPlate = (options: CreateTopbarPlateOptions): TopbarPlateController => {
  const [hidden, setHiddenSignal] = createSignal(options.initiallyHidden ?? true);
  const setHidden = (next: boolean) => {
    if(hidden() === next) return;
    setHiddenSignal(next);
    options.onVisibilityChange?.(!next);
  };

  let plateEl: HTMLDivElement;
  const host = document.createElement('div');

  const dispose = render(() => (
    <TopbarPlate
      modifier={options.modifier}
      hidden={hidden()}
      class={options.class?.()}
      onClick={options.onClick}
      ref={(el) => (plateEl = el)}
    >
      {options.render({hidden, setHidden})}
    </TopbarPlate>
  ), host);

  return {
    container: plateEl!,
    height: options.height,
    hidden,
    setHidden,
    isVisible: () => !hidden(),
    destroy: () => {
      dispose();
      plateEl?.remove();
    }
  };
};
