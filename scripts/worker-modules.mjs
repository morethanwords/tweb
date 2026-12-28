import esbuild from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseAst} from 'vite';
import {reachable} from './graph.mjs';
import {explicitAccepts, specifierResolver} from './hot-accepts.mjs';

export const PAGE_ENTRY = 'src/index.ts';

const externalize = {
  name: 'externalize',
  setup(build) {
    build.onResolve({filter: /\?|\.(s?css|svg|png|jpe?g|webp|gif|wasm|woff2?|ttf|html|hbs|mp3|tgs|lottie)$/}, (a) => ({path: a.path, external: true}));
  }
};

/** The modules the entry points come to, each with what it imports (types aside); paths from `root` */
export async function importGraph(entryPoints, root, keeps = () => true) {
  const result = await esbuild.build({
    entryPoints, absWorkingDir: root, bundle: true, write: false, metafile: true, splitting: true, format: 'esm',
    outdir: path.join(os.tmpdir(), 'import-graph-out'), platform: 'node', packages: 'external', logLevel: 'silent',
    jsx: 'preserve', plugins: [externalize]
  }).catch((e) => e);
  if(!result.metafile) {
    throw new Error('esbuild failed:\n' + (result.errors || []).slice(0, 5).map((e) => e.text + ' @ ' + e.location?.file).join('\n'));
  }
  const {inputs} = result.metafile;
  return new Map(Object.entries(inputs).map(([file, input]) => [
    file,
    input.imports.filter((i) => !i.external && inputs[i.path] && keeps(file, i.path)).map((i) => ({to: i.path, kind: i.kind}))
  ]));
}

export const isWorkerEntry = (file) => /\.work(er|let)\.[jt]s$/.test(file);

export function workerEntries(root) {
  const found = ['sw.ts'];
  const visit = (dir) => {
    for(const entry of fs.readdirSync(path.join(root, dir), {withFileTypes: true})) {
      const p = path.join(dir, entry.name);
      if(entry.isDirectory()) {
        if(entry.name !== 'tests' && entry.name !== 'vendor') visit(p);
      } else if(isWorkerEntry(entry.name)) {
        // as the graph names it
        found.push(p.split(path.sep).join('/'));
      }
    }
  };
  visit('src');
  return found;
}

/**
 * The modules another one accepts by name, with what an `index` of them is made of: that one knows what to do with an edit of them,
 * which must reach it. `read` takes an edited file in, and tells whether what it accepts is not what it was.
 */
export function acceptedByOthers(root) {
  // by the file that accepts them; a folder ends with a slash
  const byFile = new Map();
  const resolveSpecifier = specifierResolver(root, (file) => fs.statSync(path.join(root, file), {throwIfNoEntry: false})?.isFile());
  const read = (file) => {
    if(!/^src\/(?!vendor\/|tests\/).+\.tsx?$/.test(file)) return false;
    const found = new Set();
    try {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      if(/\.accept\(\s*['"`[]/.test(source)) for(const specifier of explicitAccepts(parseAst(source, {lang: file.endsWith('x') ? 'tsx' : 'ts'})).deps) {
        const accepted = resolveSpecifier(file, specifier)?.split(path.sep).join('/');
        if(!accepted) continue;
        found.add(accepted);
        if(/\/index\.tsx?$/.test(accepted)) found.add(path.posix.dirname(accepted) + '/');
      }
    } catch(err) {
      // does not parse yet
      if(err.code !== 'ENOENT') return false;
    }

    const previous = byFile.get(file) ?? new Set();
    if(found.size) byFile.set(file, found);
    else byFile.delete(file);
    return found.size !== previous.size || [...found].some((each) => !previous.has(each));
  };
  for(const name of fs.readdirSync(path.join(root, 'src'), {recursive: true})) read('src/' + name.split(path.sep).join('/'));
  return {
    read,
    has: (name) => [...byFile.values()].some((accepted) => accepted.has(name) || [...accepted].some((each) => each.endsWith('/') && name.startsWith(each)))
  };
}

/** Every module a worker loads, an audio worklet too */
export async function workerModules(root) {
  const entries = workerEntries(root);
  const graph = await importGraph(entries, root);
  return reachable(entries, (file) => (graph.get(file) || []).map(({to}) => to));
}
