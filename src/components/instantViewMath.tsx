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
import {onAppWindowChange, requestAppWindowFrame} from '@helpers/appWindow';
import {hotEffect} from '@helpers/hotModule';
import {TextWithEntities} from '@layer';
import {updateGraphemeOffsets} from '@lib/richTextProcessor/graphemes';
import anchorHref from '@lib/richTextProcessor/anchorHref';
import createMessageTextRevealLeafBinding from '@components/chat/bubbleParts/solidMessageText/revealLeafBinding';
import {
  MessageTextLayoutEvent,
  MessageTextPhase,
  MessageTextRevealCoordinator
} from '@components/chat/bubbleParts/solidMessageText';

// Temml writes `\label{foo}` straight into `id="foo"`, and formula sources arrive in message
// content — so a message would otherwise pick ids for the document. That is two problems: an id is
// exposed on `window` under its own name (a DOM-clobbering primitive), and it can collide with an
// id the app or another formula already owns. Rewrite every id, and the `\ref` links pointing at
// them, into a per-render namespace: the dashes keep it off the global scope and the counter keeps
// each rendered formula to itself.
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

// A formula's source is bounded by the message limit (32 KB); what it turns into is not. Temml's
// `maxExpand` counts macro expansions, not their size, so `\def\x{…200 chars…}` used 999 times
// grew 2 KB of message into 200k tokens, and one `\def\x#1{#1#1…}` fed a long argument does the
// same in a single expansion; a dozen nested `\cancelto`s build their body 2^12 times without any
// macro at all. The MathML is worse still: Chrome appends `<mi>` siblings in quadratic time, so
// 100k of them held the main thread for 14 s and left the tab at "Page Unresponsive" every time
// the chat opened. patches/temml.patch adds two budgets, both enforced while the work happens
// rather than after it: every token an expansion emits is charged against `maxExpandTokens` by
// the length of its text (a `\verb|…|`, a control word or a letter with its combining marks is one
// token of any length), and every element the builder creates against `maxNodes` — a `\ref`'s
// `<a>` as well as a MathML node — with text at a node for every 16 characters, about what its
// layout costs (a `\verb` is one node whatever it holds). A formula over either falls back to its
// source, like one that does not parse. 4k nodes is three times the largest formula anyone writes
// (a 12×12 matrix of fractions is 1.2k) and costs ~50 ms to build and lay out.
export const MAX_FORMULA_EXPANDED_TOKENS = 100_000;
export const MAX_FORMULA_NODES = 4_000;

// What a typeset formula costs, in the nodes `maxNodes` counts: its elements, and its text at a
// node for every 16 characters.
const getFormulaCost = (element: HTMLElement) =>
  element.getElementsByTagName('*').length + (element.textContent.length >> 4);

// Typesetting is synchronous and its cost is the size of the result: in Chrome, layout is ~10 µs
// per MathML node whatever the tree's shape, on top of the build. A message can hold dozens of
// formulas at the node budget, and a chat opens with dozens of messages, so that work must not
// all land in the frame the chat opens in. Formulas are typeset through a queue with a per-frame
// allowance: while a frame has allowance left they typeset right away — an ordinary screen of
// messages fits in one frame and looks as before — and once it is spent the rest keep showing
// their source until the next frame. The chat is interactive from the first frame however much
// math it carries, and no frame does more than the allowance plus one formula.
//
// A formula is charged for the time it took as well, at the rate of one at the node budget (4k
// nodes in ~50 ms), whichever is more: parsing leaves nothing behind, and one that fails after
// expanding the whole token budget (~20 ms) leaves no node at all — by nodes alone any number of
// those would run in one task.
//
// The composer's formulas (`immediate`) have an allowance and a queue of their own, served first:
// a formula the user types must not wait behind the backlog of the chat under it, and appears at
// once; a set of them — a paste, a draft, a message opened for editing — is spread over frames
// like the chat's. What they spend counts against the chat's allowance as well.
const FRAME_NODE_ALLOWANCE = 2_000;
const NODES_PER_MS = 80;
let frameNodes = 0;
let frameComposerNodes = 0;
// the frame asked of the window the app is in (a Document Picture-in-Picture one too: the tab's own gives none while
// it is hidden behind it), asked again of the next one when the app moves
let cancelFrame: () => void;
const waiting: Array<() => number> = [];
const waitingInComposer: Array<() => number> = [];

function chargeFrame(typeset: () => number, immediate?: boolean) {
  const started = performance.now();
  const nodes = Math.max(typeset(), (performance.now() - started) * NODES_PER_MS);
  frameNodes += nodes;
  if(immediate) frameComposerNodes += nodes;
}

// a queue's turn in a frame, while the allowance lasts: those that had it go in one cut, not one by one off the front,
// which moves all the rest each time (a page's worth can wait)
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
  cancelFrame = requestAppWindowFrame(() => {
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

hotEffect(import.meta.hot, () => onAppWindowChange(() => {
  if(!cancelFrame) return;
  cancelFrame();
  cancelFrame = undefined;
  armFrame();
}));

// Runs `typeset` (which returns the nodes it added) right away if the current frame has allowance
// left — synchronously, so the common case costs no extra tick — and otherwise in a later frame.
// `immediate` is the composer's: see its allowance above.
function typesetWithinFrameAllowance(typeset: () => number, immediate?: boolean) {
  if((immediate ? frameComposerNodes : frameNodes) < FRAME_NODE_ALLOWANCE) chargeFrame(typeset, immediate);
  else (immediate ? waitingInComposer : waiting).push(typeset);
  armFrame();
}

// Each budget above bounds one formula or one frame, not what they add up to: a message holds
// hundreds of formulas just under the node budget, and typeset one after another they made a
// million nodes, the frames stretched to most of a second each as the page filled, and every
// garbage collection after that froze the tab for seconds walking them. So the formulas on the
// page share a budget, whichever messages and pages they are in: a typeset formula holds its
// nodes until its middleware is cleaned (typeset anew, or gone with its message), and while the
// page holds the budget the next ones keep showing their source and wait for nodes to be given
// back. Such a formula's promise settles as it starts waiting: what waits for a text's formulas
// (its layout) waits for what is drawn, and hears of the formula again through `onReplaced`.
// 50k nodes is a thousand ordinary formulas, and laid out they hold the main thread for a fifth
// of a second at the longest.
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

// Render LaTeX `source` into `element` as MathML. Shows the raw source until Temml loads and its
// turn comes, and as a fallback if the library fails to load, the source doesn't parse (matches
// WebA's behaviour) or the formula is over budget. `immediate` is for the composer: see
// `typesetWithinFrameAllowance`; its formulas are the user's own, whatever the chat under it
// holds, so they are not charged to the page. `middleware` keeps a formula that waits for its turn
// from being typeset once its element shows something else. `onReplaced` runs right after the
// source gives way to the formula (or to the fallback), in the same task: before anything
// observing the DOM hears of it; `late`: after the promise settled (it waited for the page).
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
    // a formula typeset in its own turn settles there and then, one that waits for a frame once it
    // has had its turn or is gone, one that waits for the page as it starts to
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

// Block math (`$$…$$`) — a Solid component used directly in the IV block renderer. Rich-message
// formulas register as regular reveal leaves, so one body-level cursor accounts for their source
// graphemes instead of letting the complete formula flash ahead of the surrounding text.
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

    // Parsing each growing source revision would make a long formula
    // quadratic, even if the reveal cursor has caught up between slow tokens.
    // Keep the grapheme-safe raw source throughout streaming/finalizing; the
    // coordinator changes finalizing to final only after the last reveal.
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
    // one that waited for the page's budget is typeset after its promise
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
  // the source rides along in the composer's own attributes, so a copied formula pastes back as
  // a formula rather than as the rendered MathML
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

// Inline math — wrapRichText emits the base64 marker as plain text. Replace each marker in the
// fragment with a span and render it with Temml (display mode off). Run on the fragment BEFORE it
// is inserted into the document, so the `\x02…` sentinels never become visible.
export function hydrateInlineMath(
  fragment: DocumentFragment | HTMLElement,
  middleware?: Middleware,
  typeset = true,
  // a formula typeset after the promise this returns settled: one that waited for the page's budget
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
      // the composer's markup for an inline formula: see `Latex`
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
