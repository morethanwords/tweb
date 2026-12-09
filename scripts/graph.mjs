// Graph walks shared by the build's boot chunks (vite.config.ts) and scripts/import-graph.mjs. A graph is given as
// `edges(node)`: the nodes it imports.

/** the nodes reachable from `roots`, the roots included; `accept(node)` false leaves a node out and does not go on from it */
export function reachable(roots, edges, accept) {
  const seen = new Set();
  const stack = [];
  const add = (node) => {
    if(!seen.has(node) && (!accept || accept(node))) seen.add(node), stack.push(node);
  };
  roots.forEach(add);
  while(stack.length) {
    for(const next of edges(stack.pop())) add(next);
  }
  return seen;
}

/**
 * strongly connected components (Tarjan's, iterative) of what is reachable from `roots`, in the order they are
 * completed: a component comes after those it imports
 */
export function stronglyConnected(roots, edges) {
  let counter = 0;
  const index = new Map(), low = new Map(), onStack = new Set(), stack = [], components = [];
  const enter = (node) => {
    index.set(node, counter), low.set(node, counter++), stack.push(node), onStack.add(node);
  };
  for(const root of roots) {
    if(index.has(root)) continue;
    const frames = [[root, edges(root), 0]];
    enter(root);
    while(frames.length) {
      const frame = frames[frames.length - 1];
      const [node, imported] = frame;
      if(frame[2] < imported.length) {
        const next = imported[frame[2]++];
        if(!index.has(next)) {
          enter(next);
          frames.push([next, edges(next), 0]);
        } else if(onStack.has(next)) {
          low.set(node, Math.min(low.get(node), index.get(next)));
        }
        continue;
      }

      frames.pop();
      if(frames.length) {
        const parent = frames[frames.length - 1][0];
        low.set(parent, Math.min(low.get(parent), low.get(node)));
      }

      if(low.get(node) === index.get(node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while(member !== node);
        components.push(component);
      }
    }
  }
  return components;
}
