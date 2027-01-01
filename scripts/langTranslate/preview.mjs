import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {REPO_ROOT, RUNS_DIR} from '../langShots/universe.mjs';

const RUNNERS_DIR = path.join(REPO_ROOT, 'e2e/langShots');
const PNPM = 'pnpm_config_verify_deps_before_run=false pnpm';

/** The base run's runners split by the config that runs them: the sandbox one, or the one on a signed-in preview. */
function runnersOf(baseDir) {
  const run = JSON.parse(fs.readFileSync(path.join(baseDir, 'run.json'), 'utf8'));
  const fixture = [], app = [];
  for(const name of run.runner ?? []) {
    if(name === 'popups' || fs.existsSync(path.join(RUNNERS_DIR, `${name}.fixture.spec.ts`))) fixture.push(name);
    else app.push(name);
  }

  return {fixture, app};
}

// * Playwright takes its arguments as patterns of file paths: `chat` alone would take chatUi too
const specsOf = (names) => names.map((name) => {
  const file = [`${name}.fixture.spec.ts`, `${name}.app.spec.ts`].find((file) => fs.existsSync(path.join(RUNNERS_DIR, file))) ?? `${name}.spec.ts`;
  return '/' + file.replace(/\./g, '\\.') + '$';
});

/**
 * The commands that shoot the base run's screens again with the pack applied and compare them with the base;
 * with `exec`, runs them (the signed-in half only when PLAYWRIGHT_BASE_URL names a test-DC preview).
 */
export function preview({pack, base, out, exec = false}) {
  const runId = path.basename(out);
  if(path.resolve(path.dirname(out)) !== RUNS_DIR) console.warn(`the run is written to ${path.join(RUNS_DIR, runId)}: runners take only its id`);
  const packFile = path.relative(REPO_ROOT, path.resolve(pack));
  const {fixture, app} = runnersOf(base);
  const env = `LANGSHOTS_RUN=${runId} LANGSHOTS_PACK=${packFile}`;
  const commands = [];
  if(fixture.length) commands.push({part: 'fixture', line: `${env} ${PNPM} langshots:popups '${specsOf(fixture).join('\' \'')}'`, args: ['langshots:popups', ...specsOf(fixture)]});
  if(app.length) commands.push({part: 'app', line: `PLAYWRIGHT_BASE_URL=<test-DC preview URL> ${env} ${PNPM} langshots:app '${specsOf(app).join('\' \'')}'`, args: ['langshots:app', ...specsOf(app)]});
  commands.push({part: 'report', line: `${PNPM} langshots:report tmp/lang-shots/${runId} --compare ${path.relative(REPO_ROOT, path.resolve(base))}`, args: ['langshots:report', path.join(RUNS_DIR, runId), '--compare', path.resolve(base)]});

  console.log(commands.map((command) => command.line).join('\n'));
  if(!exec) return true;
  const childEnv = {...process.env, LANGSHOTS_RUN: runId, LANGSHOTS_PACK: packFile, pnpm_config_verify_deps_before_run: 'false'};
  // * a runner that failed still leaves its screens for the report, but the preview has not succeeded
  let ok = true;
  for(const command of commands) {
    if(command.part === 'app' && !process.env.PLAYWRIGHT_BASE_URL) {
      console.log('skipped the signed-in runners: no PLAYWRIGHT_BASE_URL');
      continue;
    }

    const result = spawnSync('pnpm', command.args, {cwd: REPO_ROOT, env: command.part === 'report' ? process.env : childEnv, stdio: 'inherit'});
    if(result.status !== 0) {
      if(command.part === 'report') return false;
      ok = false;
    }
  }

  return ok;
}
