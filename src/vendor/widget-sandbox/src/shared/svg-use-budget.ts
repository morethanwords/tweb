// tweb: the SVG `<use>` expansion budget (UPSTREAM.md item 18). A `<use>` makes the browser clone the subtree it names,
// and the `<use>` elements inside that clone clone theirs: ten `<use>` of the level below on each of five levels draw
// 10^5 rectangles from 51 `<use>` elements, 60 elements in all (corpus/attacks/render-svg-use-fanout). The node and
// depth caps count the elements the widget sends, not what the browser instantiates from them, and no browser bounds
// an acyclic fan-out: on a bare page
// 10^5 rectangles took Chromium 4.2 s and 1.1 GB, WebKit 6.8 s, Firefox 5.0 s; 10^6 took each past 30 s and 6–8 GB, the
// page frozen (headless, on a bare page, 2026-11). A cycle does not stop it either: the browsers refuse only the `<use>`
// that would close it (see svgUseExpansion). The validator counts, after each batch, the nodes every `<use>` of the
// attached document makes the browser instantiate, and strict stops the widget past the budget.

/**
 * Nodes the browser may instantiate for a widget's `<use>` elements together: the size of the document node cap (2000)
 * again, not a guarantee about what a widget holds in all. At ~10 µs a node, an estimate from the measurements on every
 * engine, that is ~20 ms, where 10^4 rectangles took 0.4–0.7 s. The corpora's largest real use instantiates 41 (an icon sprite of 16
 * uses); an icon of five paths used 300 times still fits, the fan-out attack instantiates 469,071.
 */
export const SVG_USE_BUDGET = 2000;

/** The widget's tree as the count reads it; `N` is a node handle (the validator's NodeId). */
export interface SvgUseTree<N> {
  /** The root of the attached tree: only what is attached is instantiated. */
  root: N;
  children(node: N): readonly N[];
  /** An element's `id`, or null. The first element in tree order holding an id is the one a reference names. */
  id(node: N): string | null;
  /** For an SVG `<use>`: the id its same-document reference (`href="#id"`, `xlink:href`) names; null otherwise. */
  href(node: N): string | null;
}

/**
 * A depth-first walk over a node's children and then its reference, with explicit stacks. `step(from, to)`
 * for each edge: true descends into `to`. `leave(node, parent)` once a node's edges are done: false stops the walk.
 */
function walkEdges<N>(root: N, children: (node: N) => readonly N[], reference: (node: N) => N | undefined,
  step: (from: N, to: N) => boolean, leave: (node: N, parent: N | undefined) => boolean): void {
  const stack: N[] = [root];
  /** Per stack entry: its children, read once. */
  const kids: (readonly N[])[] = [children(root)];
  /** Per stack entry: the next edge (children.length: the reference; past it: done). */
  const next: number[] = [0];
  while (stack.length) {
    const top = stack.length - 1;
    const node = stack[top];
    const i = next[top]++;
    const isReference = i === kids[top].length;
    const to = i < kids[top].length ? kids[top][i] : isReference ? reference(node) : undefined;
    if (to !== undefined) {
      if (step(node, to)) { stack.push(to); kids.push(children(to)); next.push(0); }
    } else if (!isReference) {
      stack.pop(); kids.pop(); next.pop();
      if (!leave(node, stack[top - 1])) return;
    }
  }
}

/**
 * The nodes the browser instantiates once every `<use>` in the tree is expanded: each `<use>` costs the size of the
 * subtree it references, the expansion of the `<use>` elements inside it included. An unknown id costs 0. A cycle is
 * counted by the browsers' rule (SVG 2's, as Blink's `HasCycleUseReferencing` applies it): a `<use>` is
 * refused — it instantiates nothing but itself — only when what it references is the use itself or one of its ancestors
 * in the expanded tree, the elements whose clones lie on the way from the document to it; everything before that is
 * instantiated, so a cycle of k groups of ten uses each instantiates ~10^(k-1) clones before it closes.
 *
 * One depth-first walk over the expanded tree with explicit stacks (a reference chain can be as long as the node cap: no
 * recursion), which stops once the count is over `budget` and returns it. A reference outside every cycle (the use and
 * what it references in different strongly connected components of the graph of children and references) cannot reach
 * back to the path that led to it, so its expansion is the same wherever it is met: counted once and remembered, which
 * keeps an acyclic sprite O(nodes). A reference inside a cycle is walked for each path; every step of such a walk
 * instantiates a node, so it ends after at most `budget` + 1 of them.
 *
 * Firefox goes far past that rule on a cycle that two or more references close (a strongly connected component whose uses
 * name two or more elements): a two-group cycle of six uses each, 152 nodes by the rule, held it past 30 s and 5 GB
 * (each use observes its target and re-clones it when a clone below changes it: 2026-11, UPSTREAM.md item 18). A cycle
 * that one reference closes — a use of its own ancestor, however many of them — it refuses as early as the rule. No real
 * drawing holds a cycle (SVG 2 makes it an error), so unless `countCycles` asks for the rule's count, such a cycle costs
 * the whole budget and more.
 */
export function svgUseExpansion<N>(tree: SvgUseTree<N>, budget = SVG_USE_BUDGET, countCycles = false): number {
  const { root } = tree;
  const children = (node: N) => tree.children(node);
  // The elements ids name (the first in tree order) and the uses.
  const byId = new Map<string, N>();
  const uses: N[] = [];
  const walk: N[] = [root];
  while (walk.length) {
    const node = walk.pop()!;
    const id = tree.id(node);
    if (id !== null && !byId.has(id)) byId.set(id, node);
    if (tree.href(node) !== null) uses.push(node);
    const kids = children(node);
    // reversed, so that nodes come off the stack in tree order
    for (let i = kids.length - 1; i >= 0; i--) walk.push(kids[i]);
  }
  const target = new Map<N, N>();
  for (const use of uses) {
    const to = byId.get(tree.href(use)!);
    if (to !== undefined) target.set(use, to);
  }
  if (!target.size) return 0;
  const reference = (node: N) => target.get(node);

  // Tarjan's components: a use in one with what it references is in a cycle.
  const index = new Map<N, number>(), low = new Map<N, number>(), component = new Map<N, number>();
  const open: N[] = [];
  const enter = (node: N) => { index.set(node, index.size); low.set(node, index.size - 1); open.push(node); };
  enter(root);
  walkEdges(root, children, reference, (from, to) => {
    if (!index.has(to)) { enter(to); return true; }
    if (!component.has(to)) low.set(from, Math.min(low.get(from)!, index.get(to)!));
    return false;
  }, (node, parent) => {
    const own = index.get(node)!;
    if (low.get(node) === own) {
      let done: N;
      do component.set(done = open.pop()!, own); while (done !== node);
    }
    if (parent !== undefined) low.set(parent, Math.min(low.get(parent)!, low.get(node)!));
    return true;
  });
  const cyclic = (use: N) => component.get(use) === component.get(target.get(use)!);
  if (!countCycles) {
    // a component whose uses name two different elements: a cycle closed by two references or more
    const named = new Map<number, N>();
    for (const [use, to] of target) {
      if (!cyclic(use)) continue;
      const c = component.get(use)!;
      const first = named.get(c);
      if (first === undefined) named.set(c, to);
      else if (first !== to) return budget + 1;
    }
  }

  // The expanded tree, depth first: the document's own nodes cost nothing, each clone 1. The path from the document to
  // the node walked holds the elements a reference may not name; an element is on it at most once (naming one that is
  // would be refused).
  const onPath = new Set<N>();
  /** What a reference outside every cycle to the element instantiates. */
  const size = new Map<N, number>();
  let total = 0;
  // per stack entry: the node, its children (read once), the next edge (children.length: the reference; past it: done),
  // whether it is a clone, and for an expansion to remember, the count when it began (-1 otherwise)
  const stack: N[] = [], kids: (readonly N[])[] = [], next: number[] = [], clone: boolean[] = [], began: number[] = [];
  const push = (node: N, isClone: boolean, remember: boolean) => {
    stack.push(node); kids.push(children(node)); next.push(0); clone.push(isClone); began.push(remember ? total : -1);
    onPath.add(node);
    if (isClone) total++;
  };
  push(root, false, false);
  while (stack.length && total <= budget) {
    const top = stack.length - 1;
    const node = stack[top];
    const i = next[top]++;
    if (i < kids[top].length) { push(kids[top][i], clone[top], false); continue; }
    if (i === kids[top].length) {
      const to = target.get(node);
      if (to === undefined) continue;
      if (!cyclic(node)) {
        const known = size.get(to);
        if (known !== undefined) total += known;
        else push(to, true, true);
      } else if (!onPath.has(to)) push(to, true, false);
      continue;
    }
    stack.pop(); kids.pop(); next.pop(); clone.pop(); onPath.delete(node);
    const from = began.pop()!;
    if (from >= 0) size.set(node, total - from);
  }
  return total;
}
