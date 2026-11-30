#!/usr/bin/env node
/*
 * The project's `tsc --noEmit` over the app as it is built: upstream's files
 * with the core patches applied (src/plugins/sdk/corePatches.ts). A plain
 * `pnpm run typecheck` checks upstream's files as they are on disk, so it
 * cannot see a patch that no longer type-checks against upstream's code.
 *
 *   node src/plugins/ci/typecheck.mjs
 *
 * The compiler is TypeScript's native one, which has no JS API to hand it
 * patched sources, so the check runs in a copy of the working tree (tracked
 * and untracked files, node_modules linked) with the patched files written
 * into it. The checkout itself is never touched.
 */

import {execFileSync, spawnSync} from 'node:child_process';
import {constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
// a computed specifier: Node strips the types, tsc does not try to resolve a .ts path from JS
const corePatchesPath = resolve(ROOT, 'src/plugins/sdk/corePatches.ts');
const {applyCorePatches, CORE_PATCH_FILES} = await import(corePatchesPath);

const copy = mkdtempSync(join(tmpdir(), 'tweb-plugins-typecheck-'));
let status = 1;
try {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28})
  .split('\0')
  .filter(Boolean);
  const dirs = new Set();
  for(const file of files) {
    const from = join(ROOT, file);
    // a file deleted but not yet staged is still listed
    if(!existsSync(from) || !lstatSync(from).isFile()) continue;
    const to = join(copy, file);
    const dir = dirname(to);
    if(!dirs.has(dir)) mkdirSync(dir, {recursive: true}), dirs.add(dir);
    // a copy-on-write clone where the filesystem has them
    copyFileSync(from, to, constants.COPYFILE_FICLONE);
  }

  symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'), 'dir');

  for(const file of CORE_PATCH_FILES) {
    const path = join(copy, file);
    writeFileSync(path, applyCorePatches(file, readFileSync(path, 'utf8')));
  }

  const run = (cmd, args) => spawnSync(cmd, args, {cwd: copy, stdio: 'inherit'}).status;
  status = run('node', ['scss-types.js']) || run(join(ROOT, 'node_modules/.bin/tsc'), ['--noEmit', '-p', 'tsconfig.json']);
  console.log(status === 0 ?
    `typecheck: no errors, with ${CORE_PATCH_FILES.size} core files patched` :
    'typecheck: failed (paths above are relative to the checkout; the copy it ran in is removed)');
} finally {
  rmSync(copy, {recursive: true, force: true});
}

process.exit(status);
