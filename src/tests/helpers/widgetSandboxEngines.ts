import fs from 'node:fs';
import path from 'node:path';
import {takeSnapshot, type Snapshot} from 'widget-sandbox/host/inline-snapshot';

type Kind = 'plain' | 'asyncify';

const WASM = path.resolve(__dirname, '../../vendor/widget-sandbox-quickjs/dist');

/** The QuickJS build the engine routes use: the plain one (`inline`, JSPI) or the asyncify one. */
export const wasmBytes = (kind: Kind) => fs.readFileSync(path.join(WASM, kind === 'plain' ? 'emscripten-module.wasm' : 'emscripten-module.asyncify.wasm'));

/** The QuickJS build of `kind`, compiled (once per suite: callers keep the module). */
export const compileQuickJS = (kind: Kind) => WebAssembly.compile(wasmBytes(kind));

/**
 * `prepared(kind)`: the compiled QuickJS build and the snapshot of it with `bundle` loaded, made once per kind. The
 * cache is the caller's own (a suite loads its own bundle), so call this once per suite; `bundle` is read on the first
 * use, when a suite builds it in `beforeAll`.
 */
export function createPreparedEngines(bundle: () => string) {
  const made = new Map<Kind, Promise<{module: WebAssembly.Module, snapshot: Snapshot}>>();
  return (kind: Kind) => {
    let p = made.get(kind);
    if(!p) made.set(kind, p = (async() => {
      const module = await compileQuickJS(kind);
      return {module, snapshot: await takeSnapshot(module, bundle())};
    })());
    return p;
  };
}
