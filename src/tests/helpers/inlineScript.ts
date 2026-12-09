import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';

const ROOT = resolve(__dirname, '../../..');

// * the plugin's own code, run outside the test's environment, where esbuild does not run (jsdom's TextEncoder is not
// * Node's): `call` gets the plugin and what is read from stdin, and gives the text it writes out
const runPlugin = (call: string, input = '') => {
  const run = `let input = ''; process.stdin.on('data', (chunk) => input += chunk).on('end', () => import('./scripts/inline-scripts-plugin.ts')
    .then((plugin) => ${call})
    .then((text) => process.stdout.write(text)))`;
  return execFileSync(process.execPath, ['--no-warnings', '-e', run], {cwd: ROOT, encoding: 'utf8', input});
};

/** A script index.html inlines (scripts/inline-scripts-plugin.ts), as the page gets it - of a build for the test servers with `testDc` */
export default function compileInlineScriptForTest(file: string, devVersion = '', testDc = false) {
  const options = JSON.stringify({devVersion, testDc});
  return runPlugin(`plugin.compileInlineScript(${JSON.stringify(file)}, {rootDir: process.cwd(), ...${options}})`);
}

/** `html` with its inline scripts' placeholders filled in, as the page is served */
export function inlineScriptsForTest(html: string) {
  return runPlugin('plugin.inlineScripts(input, {rootDir: process.cwd()})', html);
}
