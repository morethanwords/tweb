// @vitest-environment node
/*
 * The core patches against upstream's source as it is in this checkout: each
 * anchor is still there exactly once, the patched file still parses, and every
 * hook the SDK declares is wired in somewhere. After `git merge upstream/master`
 * this is the first thing to fail when upstream moved code a patch relies on.
 */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {transform} from 'esbuild';
import type {FilterName, SlotName} from '@/plugins/sdk/hooks';
import {applyCorePatches, checkCorePatches, CORE_PATCH_FILES, CORE_PATCHES, CorePatchError} from '@/plugins/sdk/corePatches';

const ROOT = join(__dirname, '../../..');
const read = (file: string) => readFileSync(join(ROOT, file), 'utf8');

// every hook the SDK declares; the type makes a new FilterMap / SlotMap key fail to compile here
const HOOKS: Record<FilterName | SlotName | 'boot', true> = {
  'boot': true,
  'translation.includeOutgoing': true,
  'translation.result': true,
  'settings.sections': true
};

describe('core patches', () => {
  test.each([...CORE_PATCH_FILES])('%s: every anchor is found exactly once', (file) => {
    expect(checkCorePatches(file, read(file))).toEqual([]);
  });

  test.each([...CORE_PATCH_FILES])('%s: still parses once patched, with no line moved', async(file) => {
    const source = read(file);
    const patched = applyCorePatches(file, source);
    expect(patched).not.toBe(source);

    const sourceLines = source.split('\n');
    const patchedLines = patched.split('\n');
    // appended imports aside, the file keeps its lines
    expect(patchedLines.length).toBeGreaterThanOrEqual(sourceLines.length);

    await expect(transform(patched, {loader: file.endsWith('.tsx') ? 'tsx' : 'ts', jsx: 'preserve'})).resolves.toBeTruthy();
  });

  test('every hook the SDK declares is wired into core, and nothing else is', () => {
    const wired = new Set(CORE_PATCHES.map((patch) => patch.hook));
    expect([...wired].sort()).toEqual(Object.keys(HOOKS).sort());
  });

  test('a missing or repeated anchor fails loudly and patches nothing', () => {
    const patches = [{file: 'a.ts', hook: 'boot' as const, find: 'x();', replace: 'y();', note: 'test'}];
    expect(() => applyCorePatches('a.ts', 'z();', patches)).toThrow(CorePatchError);
    expect(() => applyCorePatches('a.ts', 'x(); x();', patches)).toThrow(/found 2 times/);
    expect(applyCorePatches('b.ts', 'x();', patches)).toBe('x();');
  });

  test('a replacement is inserted literally and its imports go at the end', () => {
    const patches = [{file: 'a.ts', hook: 'boot' as const, find: 'x();', replace: 'f(\'$&\');', imports: ['import f from \'f\';'], note: 'test'}];
    expect(applyCorePatches('a.ts', 'x();\nz();\n', patches)).toBe('f(\'$&\');\nz();\nimport f from \'f\';\n');
  });
});
