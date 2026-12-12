import type Chat from '@components/chat/chat';
import noop from '@helpers/noop';
import shallowCopy from '@helpers/dom/shallowCopy';

/**
 * A hidden copy of the bubble's chain, where a widget runs its first task before its bubble is in the chat. Hidden by
 * clipping: not by visibility (the renderer's `:host{all:initial}` makes a widget visible again) nor opacity (WebKit
 * samples the animations of a transparent subtree sparsely: a widget's first `animationiteration` events were lost).
 */

type Layer = {
  layer: HTMLElement,
  observer: ResizeObserver,
  sized: Promise<void>,
  users: number
};

const layers = new WeakMap<Chat, Layer>();

function getLayer(chat: Chat): Layer {
  let entry = layers.get(chat);
  if(entry) return entry;
  const bubbles = chat.bubbles;
  const layer = document.createElement('div');
  layer.style.cssText = 'position:absolute;top:var(--chat-padding-top,0px);left:0;height:0;overflow:hidden;pointer-events:none;contain:strict;';
  layer.setAttribute('aria-hidden', 'true');
  let markSized: () => void;
  const sized = new Promise<void>((resolve) => markSized = resolve);
  const view = bubbles.container.ownerDocument.defaultView ?? window;
  const observer = new view.ResizeObserver(([entry]) => {
    layer.style.width = entry.contentRect.width + 'px';
    markSized();
  });
  observer.observe(bubbles.scrollable.container);
  bubbles.container.append(layer);
  layers.set(chat, entry = {layer, observer, sized, users: 0});
  return entry;
}

export type WidgetStage = {
  container: HTMLElement,
  reveal: () => () => void,
  mover?: HTMLElement,
  overlay?: HTMLElement,
  dispose: () => void
};

/**
 * Makes the point (x, y) of a widget's frame (widget CSS px) hit-testable for one synchronous call (the widget's
 * `elementFromPoint`) by shifting `mover` so that it lands over the chat; returns what puts it back. No frame is
 * painted, nor input taken, in between.
 */
export function reachPoint(frame: HTMLElement, x: number, y: number, mover: HTMLElement): () => void {
  const doc = frame.ownerDocument;
  const view = doc.defaultView;
  const rect = frame.getBoundingClientRect();
  const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
  const px = rect.left + x * scale, py = rect.top + y * scale;
  const inView = px >= 0 && py >= 0 && px < view.innerWidth && py < view.innerHeight;
  if(inView && doc.elementFromPoint(px, py) === frame) return noop;

  const area = (mover.closest('.scrollable') ?? doc.documentElement).getBoundingClientRect();
  const top = Math.max(area.top, 0), bottom = Math.min(area.bottom, view.innerHeight);
  const left = Math.max(area.left, 0), right = Math.min(area.right, view.innerWidth);
  const dx = px < left || px >= right ? (left + right) / 2 - px : 0;
  const dy = (top + bottom) / 2 - py;
  const style = mover.style.cssText;
  // `translate` composes with a transform the bubble has
  mover.style.translate = `${dx}px ${dy}px`;
  mover.style.zIndex = '2147483647';
  if(view.getComputedStyle(mover).position === 'static') mover.style.position = 'relative';
  return () => mover.style.cssText = style;
}

const REVEALED = 'pointer-events:auto;overflow:visible;contain:none;clip-path:none;z-index:2147483647;';

function revealer(copy: HTMLElement, layer: HTMLElement, clipping?: HTMLElement) {
  return () => {
    const style = layer.style.cssText;
    const overflow = clipping?.style.overflow;
    layer.style.cssText = style + REVEALED;
    copy.inert = false;
    if(clipping) clipping.style.overflow = 'visible';
    return () => {
      layer.style.cssText = style;
      copy.inert = true;
      if(clipping) clipping.style.overflow = overflow;
    };
  };
}

export async function stageInChat(
  chat: Chat,
  block: HTMLElement,
  overlay?: HTMLElement,
  cancelled?: Promise<void>
): Promise<WidgetStage | undefined> {
  const bubble = block.closest('.bubble');
  if(!bubble || !chat?.bubbles?.container) return;
  const entry = getLayer(chat);
  ++entry.users;
  const release = () => {
    if(--entry.users || layers.get(chat) !== entry) return;
    entry.observer.disconnect();
    entry.layer.remove();
    layers.delete(chat);
  };
  // Race cancellation against sizing because a removed chat can go away before its observer reports a width.
  const sized = await Promise.race([entry.sized.then(() => true), ...(cancelled ? [cancelled.then(() => false)] : [])]);
  if(!sized) {
    release();
    return;
  }

  const column = document.createElement('div');
  column.className = chat.bubbles.chatInner.className;
  column.style.cssText = 'position:absolute;top:0;left:0;right:0;min-height:0;transform:none;transition:none;';
  column.inert = true;
  const dateGroup = document.createElement('div');
  dateGroup.className = 'bubbles-date-group';
  const group = document.createElement('div');
  group.className = 'bubbles-group';
  column.append(dateGroup);
  dateGroup.append(group);

  const path: HTMLElement[] = [];
  for(let node: HTMLElement = block; node; node = node === bubble ? null : node.parentElement) path.unshift(node);
  let parent: HTMLElement = group;
  const copies = new Map<Element, HTMLElement>();
  for(const node of path) {
    // Copy only the styling here so the staged elements have no data attributes that identify them as chat bubbles.
    const copy = shallowCopy(node as HTMLElement);
    parent.append(copy);
    copies.set(node, parent = copy);
  }

  // after the block's chain, as the bubble has it (the time comes last in its content)
  const overlayParent = overlay && copies.get(overlay.parentElement);
  const overlayCopy = overlayParent?.appendChild(overlay.cloneNode(true) as HTMLElement);

  entry.layer.append(column);
  return {
    container: parent,
    reveal: revealer(column, entry.layer),
    mover: column,
    overlay: overlayCopy,
    dispose: () => {
      column.remove();
      release();
    }
  };
}

export function stageInBlock(block: HTMLElement): WidgetStage {
  const container = document.createElement('div');
  container.style.cssText = 'position:absolute;inset:0;clip-path:inset(50%);pointer-events:none;';
  container.inert = true;
  container.setAttribute('aria-hidden', 'true');
  block.append(container);
  return {container, reveal: revealer(container, container, block), dispose: () => container.remove()};
}
