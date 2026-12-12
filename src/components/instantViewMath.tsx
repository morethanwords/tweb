/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createEffect, createMemo, createSignal, JSX, onCleanup, untrack} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {getMiddleware, Middleware} from '@helpers/middleware';
import {MATH_MARKER_RE, decodeInlineMath} from '@helpers/math/mathMarker';
import styles from '@components/instantViewStyles';
import loadTemml from '@helpers/math/loadTemml';
import {appFrame} from '@helpers/schedulers';
import {TextWithEntities} from '@layer';
import {updateGraphemeOffsets} from '@lib/richTextProcessor/graphemes';
import anchorHref from '@lib/richTextProcessor/anchorHref';
import createMessageTextRevealLeafBinding from '@components/chat/bubbleParts/solidMessageText/revealLeafBinding';
import {
  MessageTextLayoutEvent,
  MessageTextPhase,
  MessageTextRevealCoordinator
} from '@components/chat/bubbleParts/solidMessageText';

// Temml writes labels into `id` and formula sources come from message content: ids are exposed on `window` (DOM clobbering) and can collide with the app's.
// Every id, and the `ref` links to it, is rewritten into a per-render namespace
let labelIdSeed = 0;
function namespaceLabelIds(element: HTMLElement) {
  const labelled = element.querySelectorAll('[id]');
  const referencing = element.querySelectorAll('[href^="#"]');
  if(!labelled.length && !referencing.length) {
    return;
  }

  const prefix = 'tml-label-' + ++labelIdSeed + '-';
  labelled.forEach((node) => node.setAttribute('id', prefix + node.getAttribute('id')));
  referencing.forEach((node) => node.setAttribute('href', anchorHref(prefix + node.getAttribute('href').slice(1))));
}

// Temml's `maxExpand` counts macro expansions, not their size, and Chrome appends MathML siblings in quadratic time: 2 KB of message grew into 100k nodes that froze the tab for 14 s.
// patches/temml.patch adds two budgets enforced while the work happens: `maxExpandTokens` (by text length) and `maxNodes` (an element, and text at a node per 16 characters).
// A formula over either falls back to its source; 4k nodes is three times the largest formula anyone writes and costs ~50 ms
export const MAX_FORMULA_EXPANDED_TOKENS = 100_000;
export const MAX_FORMULA_NODES = 4_000;

const getFormulaCost = (element: HTMLElement) =>
  element.getElementsByTagName('*').length + (element.textContent.length >> 4);

// Typesetting is synchronous and costs ~10 µs of layout per MathML node, so a chat opening with dozens of messages must not typeset it all in one frame: formulas go through a queue with a per-frame allowance.
// While a frame has allowance they typeset right away; once spent the rest keep showing their source until the next frame.
// A formula is also charged for its time (one node budget per ~50 ms), whichever is more: parsing leaves no nodes, so by nodes alone many failing formulas would run in one task.
// The composer's formulas (`immediate`) have an allowance and a queue of their own, served first, so what the user types appears at once; what they spend counts against the chat's allowance too
const FRAME_NODE_ALLOWANCE = 2_000;
const NODES_PER_MS = 80;
let frameNodes = 0;
let frameComposerNodes = 0;
// the frame is asked of the window the app is in (a Document PiP one too: the tab's own gives none while hidden behind it)
let cancelFrame: () => void;
const waiting: Array<() => number> = [];
const waitingInComposer: Array<() => number> = [];

function chargeFrame(typeset: () => number, immediate?: boolean) {
  const started = performance.now();
  const nodes = Math.max(typeset(), (performance.now() - started) * NODES_PER_MS);
  frameNodes += nodes;
  if(immediate) frameComposerNodes += nodes;
}

// a queue's turn in a frame: those that had it go in one cut, not one by one off the front, which moves all the rest each time
function drain(queue: Array<() => number>, immediate?: boolean) {
  let taken = 0;
  try {
    while(taken < queue.length && (immediate ? frameComposerNodes : frameNodes) < FRAME_NODE_ALLOWANCE) {
      chargeFrame(queue[taken++], immediate);
    }
  } finally {
    queue.splice(0, taken);
  }
}

function armFrame() {
  if(cancelFrame) return;
  cancelFrame = appFrame(() => {
    cancelFrame = undefined;
    frameNodes = frameComposerNodes = 0;
    try {
      drain(waitingInComposer, true);
      drain(waiting);
    } finally {
      // a spent allowance needs one more frame to reset it, or the next formula to arrive —
      // seconds later, with nothing queued — would wait a frame and flash its source
      if(waiting.length || waitingInComposer.length || frameNodes >= FRAME_NODE_ALLOWANCE) armFrame();
    }
  });
}

function typesetWithinFrameAllowance(typeset: () => number, immediate?: boolean) {
  if((immediate ? frameComposerNodes : frameNodes) < FRAME_NODE_ALLOWANCE) chargeFrame(typeset, immediate);
  else (immediate ? waitingInComposer : waiting).push(typeset);
  armFrame();
}

// Each budget bounds one formula or one frame, not their sum: hundreds of formulas just under the node budget made a million nodes and froze the tab on every garbage collection.
// So the formulas on the page share a budget (50k nodes): a typeset formula holds its nodes until its middleware is cleaned, and the next ones show their source and wait.
// Such a formula's promise settles as it starts waiting; what waits for the text's formulas hears of them again through `onReplaced`
const MAX_PAGE_FORMULA_NODES = 50_000;
let pageNodes = 0;
const waitingForPage = new Set<() => number>();

// the waiting formulas take their turn in the frames to come, not inside the cleanup that gave
// the nodes back
function givePageNodesBack(nodes: number) {
  pageNodes -= nodes;
  if(pageNodes >= MAX_PAGE_FORMULA_NODES || !waitingForPage.size) return;
  // one by one: as many as wait would be too many arguments for a call
  for(const typeset of waitingForPage) waiting.push(typeset);
  waitingForPage.clear();
  armFrame();
}

// Shows the raw source until Temml loads and its turn comes, and as a fallback if the library fails, the source does not parse or the formula is over budget.
// `immediate` is the composer's: its formulas are not charged to the page. `onReplaced` runs right after the source gives way, in the same task; `late`: after the promise settled (it waited for the page)
export function renderLatexInto(
  element: HTMLElement,
  source: string,
  isBlock: boolean,
  middleware?: Middleware,
  immediate?: boolean,
  onReplaced?: (late: boolean) => void
) {
  element.textContent = source;
  const chargesPage = !immediate && !!middleware;
  return loadTemml().then((temml) => {
    let done = false;
    let settle: () => void;
    let waitedForPage = false;
    const finish = () => {
      done = true;
      settle?.();
    };
    const typeset = () => {
      if(middleware && !middleware()) {
        finish();
        return 0;
      }

      if(chargesPage && pageNodes >= MAX_PAGE_FORMULA_NODES) {
        if(!waitedForPage) {
          waitedForPage = true;
          middleware.onClean(() => waitingForPage.delete(typeset));
        }

        waitingForPage.add(typeset);
        finish();
        return 0;
      }

      try {
        element.textContent = '';
        temml.render(source, element, {
          displayMode: isBlock,
          throwOnError: true,
          maxExpandTokens: MAX_FORMULA_EXPANDED_TOKENS,
          maxNodes: MAX_FORMULA_NODES
        });
        namespaceLabelIds(element);
        const nodes = getFormulaCost(element);
        if(chargesPage) {
          pageNodes += nodes;
          middleware.onClean(() => givePageNodesBack(nodes));
        }

        return nodes;
      } catch{
        element.textContent = source;
        return 0;
      } finally {
        onReplaced?.(done);
        finish();
      }
    };

    typesetWithinFrameAllowance(typeset, immediate);
    if(!done) return new Promise<void>((resolve) => settle = resolve);
  }, () => {
    if(middleware && !middleware()) return;
    element.textContent = source;
    onReplaced?.(false);
  });
}

export function Latex(props: {
  source: string,
  isBlock?: boolean,
  sourceRevision?: Accessor<number>,
  phase?: Accessor<MessageTextPhase>,
  revealCoordinator?: MessageTextRevealCoordinator,
  onTextLayout?: (event: MessageTextLayoutEvent) => void
}): JSX.Element {
  let ref: HTMLSpanElement;
  let generation = getMiddleware();
  let offsetsText = '';
  let offsets = [0];
  let renderKey: string;
  const sourceRevision = () => props.sourceRevision?.() ?? 0;
  const phase = () => props.phase?.() ?? 'final';
  const value = createMemo<TextWithEntities>(() => ({
    _: 'textWithEntities',
    text: props.source || '',
    entities: []
  }));
  const revealBinding = createMessageTextRevealLeafBinding({
    coordinator: props.revealCoordinator,
    value,
    element: () => ref
  });
  const revealLeaf = revealBinding?.leaf;
  const coordinatedPhase = revealLeaf ? props.revealCoordinator.phase : undefined;
  const [renderedSourceRevision, setRenderedSourceRevision] = createSignal(untrack(sourceRevision));

  const visibleSource = createMemo(() => {
    const source = value().text;
    const visibleGraphemes = revealLeaf?.visibleGraphemes();
    if(visibleGraphemes === undefined) return source;

    if(source !== offsetsText) {
      const append = source.length >= offsetsText.length && source.startsWith(offsetsText);
      offsets = updateGraphemeOffsets(offsetsText, offsets, source, append);
      offsetsText = source;
    }

    const index = Math.max(0, Math.min(Math.floor(visibleGraphemes), offsets.length - 1));
    return source.slice(0, offsets[index]);
  });

  createEffect(() => {
    const revision = revealLeaf ? untrack(sourceRevision) : sourceRevision();
    if(revealBinding && !revealBinding.ready()) return;
    const source = visibleSource();
    const fullSource = value().text;
    const currentPhase = coordinatedPhase?.() ?? phase();
    const complete = source === fullSource;
    const shouldTypeset = complete && currentPhase === 'final';
    const nextRenderKey = `${shouldTypeset ? 'latex' : 'raw'}\x00${source}`;
    setRenderedSourceRevision(revision);
    if(nextRenderKey === renderKey) return;
    renderKey = nextRenderKey;

    generation.destroy();
    generation = getMiddleware();
    const middleware = generation.get();
    if(!source) {
      ref.textContent = '';
      props.onTextLayout?.({
        element: ref,
        sourceRevision: revision,
        phase: currentPhase,
        reason: 'render',
        renderMode: 'replace'
      });
      return;
    }

    // parsing each growing source revision would make a long formula quadratic: keep the grapheme-safe raw source while streaming; the coordinator changes finalizing to final after the last reveal
    if(!shouldTypeset) {
      ref.textContent = source;
      props.onTextLayout?.({
        element: ref,
        sourceRevision: revision,
        phase: currentPhase,
        reason: 'render',
        renderMode: 'replace'
      });
      return;
    }

    const resourcesReady = () => {
      if(!middleware()) return;
      props.onTextLayout?.({
        element: ref,
        sourceRevision: untrack(sourceRevision),
        phase: coordinatedPhase ? untrack(coordinatedPhase) : untrack(phase),
        reason: 'resources-ready',
        renderMode: 'replace'
      });
    };
    const ready = renderLatexInto(ref, source, props.isBlock, middleware, false, (late) => late && resourcesReady());
    props.onTextLayout?.({
      element: ref,
      sourceRevision: revision,
      phase: currentPhase,
      reason: 'render',
      renderMode: 'replace'
    });
    ready.then(resourcesReady);
  });
  onCleanup(() => {
    generation.destroy();
  });
  return (
    <span
      ref={ref!}
      class={classNames(styles.Latex, props.isBlock && styles.LatexBlock)}
      data-source-revision={renderedSourceRevision()}
      data-block-math={props.isBlock ? '' : undefined}
      data-inline-math={props.isBlock ? undefined : ''}
      data-source={props.source}
    />
  );
}

// run on the fragment before it is inserted, so the sentinels never become visible
export function hydrateInlineMath(
  fragment: DocumentFragment | HTMLElement,
  middleware?: Middleware,
  typeset = true,
  onLate?: () => void
) {
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  const work: Promise<unknown>[] = [];
  let node: Node;
  while((node = walker.nextNode())) {
    if(node.nodeValue.includes('\x02')) {
      textNodes.push(node as Text);
    }
  }

  for(const textNode of textNodes) {
    const text = textNode.nodeValue;
    MATH_MARKER_RE.lastIndex = 0;
    if(!MATH_MARKER_RE.test(text)) {
      continue;
    }

    MATH_MARKER_RE.lastIndex = 0;
    const pieces = document.createDocumentFragment();
    let last = 0;
    let m: RegExpExecArray;
    while((m = MATH_MARKER_RE.exec(text))) {
      if(m.index > last) {
        pieces.append(text.slice(last, m.index));
      }
      const span = document.createElement('span');
      span.className = styles.LatexInline;
      const source = decodeInlineMath(m[1]);
      span.dataset.inlineMath = '';
      span.dataset.source = source;
      if(typeset) work.push(renderLatexInto(span, source, false, middleware, false, (late) => late && onLate?.()));
      else span.textContent = source;
      pieces.append(span);
      last = m.index + m[0].length;
    }
    if(last < text.length) {
      pieces.append(text.slice(last));
    }
    textNode.replaceWith(pieces);
  }
  return work.length ? Promise.allSettled(work) : undefined;
}
