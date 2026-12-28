// @vitest-environment node
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
// @ts-ignore a dev server script, plain JavaScript
import hotReloadPlugin from '../../scripts/hot-reload-plugin.mjs';

describe('the dev server\'s hot reload plugin', () => {
  let root: string;
  beforeEach(() => root = mkdtempSync(join(tmpdir(), 'hot-reload-plugin-')));
  afterEach(() => rmSync(root, {recursive: true, force: true}));

  const HELPER = 'export function scale(n) { return n * 3; }\n';
  const write = (name: string, code: string) => {
    mkdirSync(dirname(join(root, name)), {recursive: true});
    writeFileSync(join(root, name), code);
  };
  const start = () => {
    const plugin = hotReloadPlugin().find((plugin: any) => plugin.transform) as any;
    plugin.configResolved({root, server: {}, logger: {}});
    const invalidated: string[] = [];
    const context = {environment: {name: 'client', moduleGraph: {
      getModulesByFile: (file: string) => new Set([file]),
      invalidateModule: (file: string) => invalidated.push(file)
    }}};
    return {
      plugin,
      invalidated,
      accepts: async(name: string) => (await plugin.transform.call(context, HELPER, join(root, name))).code.includes('import.meta.hot.accept'),
      edit: (name: string, code: string) => {
        write(name, code);
        return plugin.watchChange.call(context, join(root, name));
      }
    };
  };
  beforeEach(() => {
    write('tsconfig.json', '{}');
    write('sw.ts', '');
  });

  test('has a module take no updates of its own once a worker loads it', async() => {
    write('src/helper.ts', 'export const double = (n: number) => n * 2;\n');
    write('src/scale.ts', HELPER);
    write('src/sound.worklet.ts', 'import {double} from \'./helper\';\nconsole.log(double(1));\n');
    const {plugin, accepts, edit, invalidated} = start();
    expect(await accepts('src/scale.ts')).toBe(true);
    expect(plugin.api.isInWorkers(join(root, 'src/helper.ts'))).toBe(true);
    expect(plugin.api.isInWorkers(join(root, 'src/scale.ts'))).toBe(false);

    await edit('src/helper.ts', 'import {scale} from \'./scale\';\nexport const double = (n: number) => scale(n) * 2;\n');
    expect(await accepts('src/scale.ts')).toBe(false);
    expect(plugin.api.isInWorkers(join(root, 'src/scale.ts'))).toBe(true);
    expect(invalidated).toEqual([join(root, 'src/scale.ts')]);
  });

  test('finds what a worker loads once a module it imports is there, too', async() => {
    write('src/other.ts', HELPER);
    write('src/sound.worklet.ts', 'import {scale} from \'./scale\';\nconsole.log(scale(1));\n');
    const {accepts, edit} = start();
    expect(await accepts('src/other.ts')).toBe(false);
    await edit('src/scale.ts', HELPER);
    expect(await accepts('src/scale.ts')).toBe(false);
    expect(await accepts('src/other.ts')).toBe(true);
  });

  test('leaves the updates of the parts of an index to who accepts it, those added later too', async() => {
    write('src/chat/stars.ts', HELPER);
    write('src/chat/state/index.ts', HELPER);
    write('src/chat/input.ts', 'import create from \'./state\';\nif(import.meta.hot) import.meta.hot.accept(\'./state\', () => create);\n');
    const {accepts, edit} = start();
    expect(await accepts('src/chat/state/index.ts')).toBe(false);
    await edit('src/chat/state/useStars.ts', HELPER);
    expect(await accepts('src/chat/state/useStars.ts')).toBe(false);
    expect(await accepts('src/chat/stars.ts')).toBe(true);
  });

  test('starts anew once another module is accepted by its name, or no longer, one that did not parse at first too', async() => {
    write('src/input.ts', 'if(import.meta.hot) import.meta.hot.accept(\'./state\', () => {}');
    write('src/state.ts', HELPER);
    write('src/other.ts', HELPER);
    const {plugin, edit} = start();
    const restart = vi.fn();
    plugin.configureServer({ws: {on: () => {}}, restart});
    const save = async(code: string) => {
      await edit('src/input.ts', code);
      return restart.mock.calls.length;
    };
    expect(await save('if(import.meta.hot) import.meta.hot.accept(\'./state\', () => {});\n')).toBe(1);
    expect(await save('if(import.meta.hot) import.meta.hot.accept(\'./state\', () => 1);\n')).toBe(1);
    expect(await save('if(import.meta.hot) import.meta.hot.accept(\'./other\', () => 1);\n')).toBe(2);
    expect(await save('')).toBe(3);
  });
});
