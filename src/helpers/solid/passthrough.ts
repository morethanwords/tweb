import {ParentProps, JSX, createRenderEffect, splitProps, untrack, children} from 'solid-js';
import {assign, insert} from 'solid-js/web';

export type PassthroughProps<E extends Element> = {element: E} & ParentProps & JSX.HTMLAttributes<E>;
export default function Passthrough<E extends Element>(props: PassthroughProps<E>): E {
  const element = untrack(() => props.element);
  const resolved = children(() => props.children);

  // Children go through `insert` once (it removes the previous nodes); `assign` below must skip them, or a changed
  // child would be appended beside the old one.
  insert(element, resolved);

  // `assign` needs to see what it applied last time, or it cannot undo anything: a `classList` key
  // that goes false is never taken off the element, and a listener is re-added on every run instead
  // of being swapped. Defaulting `prevProps` to a fresh `{}` each run threw all of that away.
  const prevProps = {};

  // A render effect, as Solid's own `spread` has it: the classes, `disabled` and the rest are on the
  // element before it goes into the document. A plain effect put them on after it was in, and a
  // layout read in between (a popup measuring itself as it opens) gave the browser a style without
  // them — so its transitions ran from the bare element to the styled one: every footer button of
  // a popup faded in from a transparent background and black text.
  createRenderEffect(() => {
    const [_, others] = splitProps(props, ['element', 'children']);
    assign(element, others, element instanceof SVGElement, true, prevProps);
  });

  return element;
}
