import {mkdtempSync, realpathSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import bundledDevPlugin, {dropOldOutputs, type MemoryFile} from '../../scripts/bundled-dev';

type Output = Parameters<Parameters<typeof dropOldOutputs>[0]['storeOutputFiles']>[0];

const dir = mkdtempSync(join(tmpdir(), 'bundled-dev-'));
afterAll(() => rmSync(dir, {recursive: true, force: true}));

function createDev() {
  const files = new Map<string, MemoryFile | (() => MemoryFile)>([['bundledDevClient.mjs', {source: ''}]]);
  const dev = {
    memoryFiles: {
      files,
      get(name: string) {
        const file = files.get(name);
        if(typeof(file) !== 'function') return file;
        const made = file();
        files.set(name, made);
        return made;
      }
    },
    storeOutputFiles(output: Output) {
      for(const {fileName} of output) files.set(fileName, () => ({source: fileName}));
    }
  };
  const servePage = dropOldOutputs(dev, dir);

  const chunk = (fileName: string) => ({type: 'chunk' as const, fileName});
  const asset = (fileName: string) => ({type: 'asset' as const, fileName});
  const appOf = (i: number) => `assets/app-0000000${i.toString(36)}.js`;
  return {
    files,
    read: (name: string) => String(dev.memoryFiles.get(name)?.source),
    appOf,
    servePage,
    store: (output: Output) => dev.storeOutputFiles(output),
    output: (i: number, ...more: string[]) => dev.storeOutputFiles([
      asset('index.html'), chunk(appOf(i)), asset(appOf(i) + '.map'), chunk('assets/same-00000000.js'), ...more.map(asset)
    ]),
    asset
  };
}

describe('dropOldOutputs', () => {
  test('keeps the code of the outputs the last pages came from, however many were made since, and the maps of the last one', () => {
    const {files, output, appOf, servePage} = createDev();
    const apps = () => [...files.keys()].filter((name) => name.startsWith('assets/app-') && !name.endsWith('.map')).sort();
    output(0);
    servePage();
    // each import() a page is the first to need makes an output
    for(let i = 1; i < 20; ++i) output(i);
    expect(apps()).toEqual([appOf(0), appOf(19)]);
    for(let i = 20; i < 29; ++i) output(i), servePage(), servePage();
    expect(apps()).toEqual(Array.from({length: 8}, (_, i) => appOf(21 + i)));
    expect([...files.keys()].filter((name) => name.endsWith('.map'))).toEqual([appOf(28) + '.map']);
    expect(files.has('assets/same-00000000.js')).toBe(true);
    expect(files.has('bundledDevClient.mjs')).toBe(true);
  });

  test('leaves only the maps unread, so that nothing else holds on to an output', () => {
    const {files, output} = createDev();
    output(0, 'index.worker-aaaaaaaa.js');
    output(1);
    expect([...files].filter(([, file]) => typeof(file) === 'function').map(([name]) => name)).toEqual(['assets/app-00000001.js.map']);
  });

  test('keeps an asset later outputs do not repeat: a worker is handed out once', () => {
    const {files, output} = createDev();
    output(0, 'index.worker-aaaaaaaa.js', 'assets/tlottie-bbbbbbbb.wasm', 'sw-cccccccc.js');
    for(let i = 1; i < 20; ++i) output(i);
    expect(files.has('index.worker-aaaaaaaa.js')).toBe(true);
    expect(files.has('assets/tlottie-bbbbbbbb.wasm')).toBe(true);
    expect(files.has('sw-cccccccc.js')).toBe(true);
  });

  test('keeps the last versions of an edited worker in memory, one an undo brought back among them, and every other at hand', () => {
    const {files, store, asset, read} = createDev();
    const versionOf = (i: number) => `index.worker-0000000${i.toString(36)}.js`;
    for(let i = 0; i < 8; ++i) store([asset(versionOf(i)), asset(versionOf(i) + '.map')]);
    expect([...files.keys()].filter((name) => name.endsWith('.map'))).toEqual([versionOf(7) + '.map']);
    store([asset(versionOf(0))]);
    for(let i = 8; i < 14; ++i) store([asset(versionOf(i))]);
    expect(files.has(versionOf(0))).toBe(true);
    expect(files.has(versionOf(13))).toBe(true);
    // Vite does not hand out again the one an undo brings back
    for(let i = 0; i < 14; ++i) expect(read(versionOf(i))).toBe(versionOf(i));
    const inMemory = [...files].filter(([name, file]) => name.startsWith('index.worker-') && Object.getOwnPropertyDescriptor(file, 'source')?.value);
    expect(inMemory).toHaveLength(8);
    expect([...files.keys()].filter((name) => name.endsWith('.map'))).toEqual([]);
  });

  test('drops a patch with the second output after it', () => {
    const {files, output} = createDev();
    output(0);
    files.set('hmr_patch_0.js', {source: ''});
    files.set('@vite/lazy_compile_0.js.map', {source: ''});
    output(1);
    expect(files.has('hmr_patch_0.js')).toBe(true);
    output(2);
    expect(files.has('hmr_patch_0.js')).toBe(false);
    expect(files.has('@vite/lazy_compile_0.js.map')).toBe(false);
  });

  test('takes what a patch brings along for no output of its own', () => {
    const {files, output, store, asset, appOf} = createDev();
    output(0);
    for(let i = 0; i < 20; ++i) store([asset(`assets/image-0000000${i.toString(36)}.png`)]);
    expect(files.has(appOf(0))).toBe(true);
    expect(files.has(appOf(0) + '.map')).toBe(true);
  });
});

describe('an edit in the bundled preview', () => {
  const start = async() => {
    const plugin = bundledDevPlugin(() => '') as any;
    plugin.config({experimental: {bundledDev: true}});
    const handled: string[][] = [], sent: any[] = [];
    const bundledDev = {
      memoryFiles: {files: new Map(), get: () => {}},
      storeOutputFiles: () => {},
      handleHmrOutput: (_client: unknown, files: string[]) => handled.push(files)
    };
    plugin.configureServer({
      config: {
        cacheDir: dir,
        plugins: [
          {name: 'tweb-hot-reload', api: {isInWorkers: (file: string) => file.endsWith('worker.ts')}},
          {name: 'widget-sandbox', api: {isOfEngine: (file: string) => file.includes('/sandbox/')}},
          {name: 'inline-scripts', api: {inputs: () => new Set()}}
        ],
        logger: {info: () => {}, warn: () => {}}
      },
      environments: {client: {bundledDev, hot: {on: () => {}, send: (payload: any) => sent.push(payload)}}},
      watcher: {on: () => {}, add: () => {}},
      middlewares: {use: () => {}},
      restart: async() => {}
    });
    return {
      transform: (file: string, code: string) => plugin.transform.handler(code, file),
      edit: (file: string) => {
        sent.length = handled.length = 0;
        plugin.watchChange(file);
        (bundledDev.handleHmrOutput as Function)({send: () => {}}, [file], {});
        return sent.length ? sent[0].type : handled.length ? 'update' : undefined;
      }
    };
  };

  test('reloads the page for what a worker runs, the widgets\' own included', async() => {
    const {edit} = await start();
    expect(edit('/src/a.worker.ts')).toBe('full-reload');
    expect(edit('/src/vendor/widget-sandbox/src/sandbox/run.ts')).toBe('full-reload');
    expect(edit('/src/a.ts')).toBe('update');
  });

  test('reloads the page once a module no longer imports a stylesheet', async() => {
    const {transform, edit} = await start();
    const file = '/src/skeleton.tsx';
    transform(file, 'import \'./skeleton.scss\';\nimport styles from \'./own.module.scss\';\n');
    transform(file, 'import styles from \'./own.module.scss\';\nimport \'./skeleton.scss\';\n');
    expect(edit(file)).toBe('update');
    transform(file, 'import styles from \'./own.module.scss\';\n');
    expect(edit(file)).toBe('full-reload');
    expect(edit(file)).toBe('update');
  });
});

describe('import() in the bundled preview', () => {
  test('a CommonJS package comes as the default export of a module, one that has exports of its own as it is', async() => {
    const plugin = bundledDevPlugin(() => '') as any;
    plugin.config({experimental: {bundledDev: true}});
    const files: Record<string, string> = {
      'qr-code-styling': realpathSync('node_modules/qr-code-styling/lib/qr-code-styling.js'),
      'fflate': realpathSync('node_modules/fflate/esm/browser.js')
    };
    const context = {resolve: async(source: string) => ({id: files[source]})};
    const resolve = (source: string, kind = 'dynamic-import') => plugin.resolveId.handler.call(context, source, '/src/index.ts', {kind});

    const id = await resolve('qr-code-styling');
    expect(plugin.load(id)).toBe(`export {default} from ${JSON.stringify(files['qr-code-styling'])};`);
    expect(await resolve('fflate')).toBeUndefined();
    expect(await resolve('qr-code-styling', 'import-statement')).toBeUndefined();
  });
});
