// Bundles produced by the Vite plugin in vite.ts (esbuild IIFE builds).
declare module 'virtual:sandbox-bundle' {
  const code: string;
  export default code;
}
declare module 'virtual:renderer-bundle' {
  const code: string;
  export default code;
}
// linkedom's selector engine, reached only through the build-time redirect in
// scripts/sandbox-build.ts (not a direct dependency, hence no types).
declare module 'css-select';

// Renderer transport, set by esbuild `define` (scripts/sandbox-build.ts).
declare const __TW_TRANSPORT__: 'port' | 'webkit';

// tweb (Web A 3.3): css-tree's entry points without the lexer (host/css-tree.ts); @types/css-tree declares the main one only
declare module 'css-tree/parser' {
  import type { parse } from 'css-tree';
  const p: typeof parse;
  export default p;
}
declare module 'css-tree/walker' {
  import type { walk, find } from 'css-tree';
  const w: typeof walk & { readonly find: typeof find };
  export default w;
}
declare module 'css-tree/generator' {
  import type { generate } from 'css-tree';
  const g: typeof generate;
  export default g;
}
declare module 'css-tree/utils' {
  export { List } from 'css-tree';
}

// tweb: the renderer with the engine for the `frame` transport (scripts/sandbox-build.ts frameBuildOptions)
declare module 'virtual:frame-bundle' {
  const code: string;
  export default code;
}
