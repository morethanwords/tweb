/*
 * The repository's whole difference from upstream: files under src/plugins/,
 * and the two workflows GitHub only reads from .github/workflows/. Nothing of
 * upstream's is edited, so merging upstream never conflicts.
 *
 * Compared with PLUGINS_UPSTREAM_REF when set (CI sets it to the upstream
 * commit a sync merged), else with where HEAD left upstream/master; skipped
 * when neither is known.
 */

import {execFileSync} from 'node:child_process';

const ALLOWED = [
  /^src\/plugins\//,
  /^\.github\/workflows\/plugins-[\w-]+\.yml$/
];

const git = (...args: string[]) => execFileSync('git', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();

function upstreamRef() {
  if(process.env.PLUGINS_UPSTREAM_REF) return process.env.PLUGINS_UPSTREAM_REF;
  try {
    return git('merge-base', 'HEAD', 'upstream/master');
  } catch{
    return undefined;
  }
}

const REF = upstreamRef();

describe.runIf(!!REF)('footprint vs upstream', () => {
  test('only src/plugins/ and the plugins workflows differ from upstream', () => {
    // the working tree, so an uncommitted edit to a core file fails too
    const changed = git('diff', '--name-only', REF).split('\n').filter(Boolean);
    const untracked = git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean);
    const outside = [...changed, ...untracked].filter((file) => !ALLOWED.some((re) => re.test(file)));
    expect(outside).toEqual([]);
  });
});
