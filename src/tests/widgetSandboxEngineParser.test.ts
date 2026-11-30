import {beforeAll, describe, expect, it} from 'vitest';
import {newQuickJSWASMModuleFromVariant, newVariant} from 'quickjs-emscripten-core';
import baseVariant from '@telegram/widget-sandbox-quickjs';
import {compileQuickJS} from '@/tests/helpers/widgetSandboxEngines';

// The QuickJS fork at fbc91d8 refuses `new super()` in the parser (UPSTREAM.md): an older engine parsed it, and the
// bytecode it made could corrupt memory. The script is only compiled, never run, so a failure is the parser's own.
const script = (extra: string) => `class A {}
class B extends A { constructor() { ${extra} super(); } }`;
const TIMEOUT = 30_000;
const kinds = ['plain', 'asyncify'] as const;
const modules = {} as Record<typeof kinds[number], WebAssembly.Module>;

function compile(kind: typeof kinds[number], code: string) {
  return newQuickJSWASMModuleFromVariant(newVariant(baseVariant, {wasmModule: () => modules[kind]})).then((QuickJS) => {
    const vm = QuickJS.newContext();
    try {
      const result = vm.evalCode(code, 'widget.js', {type: 'global', compileOnly: true});
      if('error' in result) {
        const error = vm.dump(result.error) as {name: string, message: string};
        result.error.dispose();
        return error;
      }
      result.value.dispose();
      return null;
    } finally {
      vm.dispose();
    }
  });
}

describe('the QuickJS build refuses `new super()` (fbc91d8)', () => {
  beforeAll(async() => {
    for(const kind of kinds) modules[kind] = await compileQuickJS(kind);
  }, TIMEOUT);

  for(const kind of kinds) {
    it(`compiles a constructor that calls super() (${kind})`, async() => {
      expect(await compile(kind, script(''))).toBeNull();
    }, TIMEOUT);

    it(`fails to compile \`new super()\` (even in dead code) with a SyntaxError (${kind})`, async() => {
      expect(await compile(kind, script('if(0) new super();'))).toMatchObject({name: 'SyntaxError'});
    }, TIMEOUT);
  }
});
