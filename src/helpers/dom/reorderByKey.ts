import Modes from '@config/modes';

/**
 * With the a11y layer, Alt and an arrow move the item a key went to a place along its run, as a drag does: a key of
 * `previous` a place back, one of `next` a place on. The key is taken whenever it is meant for an item, one that can
 * go no further too, so that it does nothing else (Alt and an arrow along the line are a browser's Back and Forward).
 * The focus stays on what had it: the move put the item somewhere else in the document, which took it off.
 */
export default function reorderByKey(e: KeyboardEvent, {previous, next, getRun, move}: {
  previous: string[],
  next: string[],
  /** the item the key went to, and the run it moves in; nothing for a key that went to none */
  getRun: (target: HTMLElement) => {item: HTMLElement, items: HTMLElement[]} | undefined,
  move: (items: HTMLElement[], from: number, to: number) => void
}) {
  const step = previous.includes(e.key) ? -1 : next.includes(e.key) ? 1 : 0;
  // * Alt alone: with another modifier it is some other shortcut's (AltGr is Ctrl and Alt on Windows)
  if(!Modes.a11y || !step || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) {
    return;
  }

  const target = e.target as HTMLElement;
  const run = getRun(target);
  if(!run) {
    return;
  }

  e.preventDefault();
  const from = run.items.indexOf(run.item);
  const to = from + step;
  if(from === -1 || to < 0 || to >= run.items.length) {
    return;
  }

  move(run.items, from, to);
  target.focus();
}
