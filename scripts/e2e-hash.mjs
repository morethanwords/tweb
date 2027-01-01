// Content-hash helpers for the cached static E2E build; zero non-stdlib deps and no import.meta
// so Playwright's CJS config loader, Vite configs, and Node ESM scripts can all import it directly.
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git']);
// only specs and Node import the simulated server: an edit of it builds nothing again
const SKIP_PATHS = new Set(['src/tests/sim']);
const SKIP_FILE_RE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|\.module\.d\.scss\.ts|^\.DS_Store)$/;
const E2E_IMPORT_RE = /['"`](\/(?:src|e2e\/fixtures)\/[\w./-]+\.(?:tsx?|scss))['"`]/g;
export const VITE_CONFIG_FILES = ['vite.config.ts', 'vite.e2e.config.ts', 'vite.popups-e2e.config.ts'];
const ROOT_CONFIG_FILES = [
  'index.html',
  'sw.ts',
  '.env',
  '.env.local',
  '.env.production',
  '.env.production.local',
  'package.json',
  'pnpm-lock.yaml',
  'node_modules/.pnpm/lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.json',
  ...VITE_CONFIG_FILES
];

export function namedE2eModules(rootDir) {
  const named = new Set();
  const dir = path.resolve(rootDir, 'e2e');
  if(!fs.existsSync(dir)) return [];
  const shots = path.join(dir, 'langShots');
  const files = [...fs.readdirSync(dir), ...(fs.existsSync(shots) ? fs.readdirSync(shots).map((name) => `langShots/${name}`) : [])];
  for(const file of files.filter((name) => name.endsWith('.ts'))) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    for(const [, modulePath] of source.matchAll(E2E_IMPORT_RE)) named.add(modulePath);
  }
  return [...named].filter((modulePath) => fs.existsSync(path.resolve(rootDir, modulePath.slice(1)))).sort();
}

function walkFiles(rootDir, dir, out) {
  if(!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));
  for(const entry of entries) {
    if(entry.isDirectory()) {
      const full = path.join(dir, entry.name);
      if(!SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(path.relative(rootDir, full).replace(/\\/g, '/'))) walkFiles(rootDir, full, out);
    } else if(entry.isFile() && !SKIP_FILE_RE.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
}

export function computeE2eHash(rootDir, canaryPort = '', env = process.env) {
  const hash = createHash('sha256');
  hash.update(`v2\0canary=${canaryPort}\0`);

  const viteEnvKeys = Object.keys(env).filter((key) => key.startsWith('VITE_')).sort();
  for(const key of viteEnvKeys) {
    hash.update(`${key}=${env[key] ?? ''}\0`);
  }

  const files = [];
  for(const rel of ROOT_CONFIG_FILES) {
    const full = path.join(rootDir, rel);
    if(fs.existsSync(full)) files.push(full);
  }
  const scriptsDir = path.join(rootDir, 'scripts');
  if(fs.existsSync(scriptsDir)) {
    for(const entry of fs.readdirSync(scriptsDir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if(entry.isFile() && /\.[cm]?[jt]s$/.test(entry.name)) files.push(path.join(scriptsDir, entry.name));
    }
  }
  walkFiles(rootDir, path.join(rootDir, 'src'), files);
  walkFiles(rootDir, path.join(rootDir, 'e2e', 'fixtures'), files);

  for(const full of files) {
    const rel = path.relative(rootDir, full).replace(/\\/g, '/');
    const content = fs.readFileSync(full);
    if(rel.startsWith('.env')) {
      const text = content.toString('utf8');
      // vite.config.ts creates an empty `.env.local` from `.env.local.example` on first dev load; treat empty `.env*` as absent.
      if(text.trim() === '') continue;
      // Include any non-VITE_ env vars expanded via `$VAR` / `${VAR}` inside `.env*` files.
      for(const [, varName] of text.matchAll(/\$\{?([A-Za-z_]\w*)\}?/g)) {
        hash.update(`env:${varName}=${env[varName] ?? ''}\0`);
      }
    }
    hash.update(rel);
    hash.update('\0');
    hash.update(content);
    hash.update('\0');
  }

  hash.update('e2eModules\0');
  for(const mod of namedE2eModules(rootDir)) {
    hash.update(mod);
    hash.update('\0');
  }

  return hash.digest('hex').slice(0, 16);
}

const processHashCache = new Map();

export function findWarmE2eHash(rootDir, canaryPort = '', env = process.env) {
  const cacheKey = `${path.resolve(rootDir)}\0${canaryPort}`;
  let hash = processHashCache.get(cacheKey);
  if(!hash) {
    hash = computeE2eHash(rootDir, canaryPort, env);
    processHashCache.set(cacheKey, hash);
  }
  return fs.existsSync(path.join(rootDir, 'tmp', 'e2e-dist', hash, '.ready')) ? hash : '';
}
