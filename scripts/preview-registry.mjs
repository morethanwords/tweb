// The previews start-preview.sh has started: each is registered in tmp/previews/<port>/ of the MAIN checkout, shared by
// all the worktrees.
import {execFileSync} from 'node:child_process';
import {readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {processAlive} from './lock-utils.mjs';

export const mainCheckout = (() => {
  const root = resolve(import.meta.dirname, '..');
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], {cwd: root, encoding: 'utf8'});
    return dirname(resolve(root, commonDir.trim()));
  } catch{
    return root;
  }
})();

export const previewRegistry = join(mainCheckout, 'tmp/previews');

function readKeyValues(path) {
  const values = {};
  for(const line of readFileSync(path, 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if(i > 0) values[line.slice(0, i)] = line.slice(i + 1);
  }
  return values;
}

/**
 * The entries of the previews that run, as start-preview.sh writes them, in the order of their ports
 * @returns {Record<string, string>[]}
 */
export function readPreviews() {
  let ports;
  try {
    ports = readdirSync(previewRegistry).filter((name) => /^\d+$/.test(name));
  } catch{
    return [];
  }

  return ports.sort((a, b) => +a - +b).map((port) => {
    try {
      return {...readKeyValues(join(previewRegistry, port, 'meta')), PORT: port};
    } catch{
      // an entry start-preview.sh is still writing, or has just removed
    }
    // start-preview.sh forgets a dead preview only on its next run
  }).filter((meta) => meta && processAlive(+meta.PID));
}
