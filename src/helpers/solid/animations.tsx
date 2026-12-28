import {Accessor, children, createComputed, createRenderEffect, createSignal, For, JSX, Show} from 'solid-js';
import {Dynamic} from 'solid-js/web';
import {AnimationList} from '@helpers/solid/animationList';
import {CROSS_FADE_KEYFRAMES, getAnimatedOptions} from '@helpers/dom/crossfadeContent';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import classNames from '@helpers/string/classNames';

type AnimationType = 'cross-fade' | 'grow-width' | 'grow-height';

export const growKeyframes = (property: 'width' | 'height', size: number): Keyframe[] => {
  return [
    {[property]: 0, opacity: 0},
    {[property]: size + 'px', opacity: 1}
  ];
};

const ANIMATIONS: {[key in AnimationType]: Keyframe[] | ((element: Element) => Keyframe[])} = {
  'cross-fade': CROSS_FADE_KEYFRAMES,
  'grow-width': (element) => growKeyframes('width', element.clientWidth),
  'grow-height': (element) => growKeyframes('height', element.clientHeight)
};

export function SimpleAnimation(props: Pick<
  Parameters<typeof AnimationList>[0], 'children' | 'keyframes' | 'appear' | 'onAfterExit'
> & {
  mode?: Parameters<typeof AnimationList>[0]['mode'],
  noItemClass?: boolean,
  itemClass?: string
}) {
  return (
    <AnimationList
      animationOptions={getAnimatedOptions()}
      keyframes={props.keyframes}
      mode={props.mode || 'replacement'}
      itemClass={classNames(!props.noItemClass && 'animated-item', props.itemClass)}
      appear={props.appear}
      onAfterExit={props.onAfterExit}
    >
      {props.children}
    </AnimationList>
  );
}

export default function Animated(props: {
  children: JSX.Element,
  type: AnimationType,
  mode?: Parameters<typeof AnimationList>[0]['mode'],
  appear?: boolean,
  noItemClass?: boolean,
  itemClass?: string,
  onAfterExit?: Parameters<typeof AnimationList>[0]['onAfterExit']
}) {
  return (
    <Dynamic
      component={SimpleAnimation}
      keyframes={ANIMATIONS[props.type]}
      mode={props.mode}
      appear={props.appear}
      noItemClass={props.noItemClass}
      itemClass={props.itemClass}
      onAfterExit={props.onAfterExit}
    >
      {props.children}
    </Dynamic>
  );
}

type AnimatedShowProps = Pick<Parameters<typeof AnimationList>[0], 'children' | 'animationOptions' | 'keyframes'> & {when: boolean};

/** A `Show` whose content is there till it has left, out of reach: an editor or a player, disposed of at once, would leave empty */
export function AnimatedShow(props: AnimatedShowProps) {
  const [mounted, setMounted] = createSignal(false);
  createComputed(() => props.when && setMounted(true));

  return (
    <Show when={mounted()}>
      <AnimatedShowContent {...props} onAfterExit={() => setMounted(props.when)} />
    </Show>
  );
}

function AnimatedShowContent(props: AnimatedShowProps & {onAfterExit: () => void}) {
  const content = children(() => props.children);
  // * before the effects of the content, which may take the focus as it comes back
  createRenderEffect(() => {
    const inert = !props.when;
    (content.toArray() as HTMLElement[]).forEach((element) => {
      const {ownerDocument} = element;
      if(inert && element.contains(ownerDocument.activeElement)) blurActiveElement(ownerDocument);
      element.inert = inert;
    });
  });

  return (
    <AnimationList
      animationOptions={props.animationOptions}
      keyframes={props.keyframes}
      mode="add-remove"
      appear
      onAfterExit={props.onAfterExit}
    >
      {props.when && content()}
    </AnimationList>
  );
}

// `overflow: hidden` makes the wrapper a block formatting context so any
// negative margins on the child are contained — `wrapper.clientHeight` then
// equals the full layout space, which is what `grow-height` animates from
// `0` to.
export function GrowHeightReveal(props: {
  when: Parameters<typeof Show>[0]['when'],
  appear?: boolean,
  class?: string,
  children: JSX.Element
}) {
  return (
    <Animated type="grow-height" noItemClass mode="add-remove" appear={props.appear ?? true}>
      <Show when={props.when}>
        <div class={props.class} style={{overflow: 'hidden'}}>
          {props.children}
        </div>
      </Show>
    </Animated>
  );
}

export function GrowHeightList<T>(props: {
  each: readonly T[],
  children: (item: T, index: Accessor<number>) => JSX.Element
}) {
  return (
    <Animated type="grow-height" noItemClass mode="add-remove" appear={false}>
      <For each={props.each}>{(item, index) => (
        <div style={{overflow: 'hidden'}}>
          {props.children(item, index)}
        </div>
      )}</For>
    </Animated>
  );
}
