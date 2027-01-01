// The two models of a run: Claude writes and decides, another one (through Codex) reviews what it wrote.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {REPO_ROOT} from '../langShots/universe.mjs';
import {sleep} from './exports.mjs';

const TRIES = 4;
const CLAUDE_TIMEOUT = 40 * 60_000;
const CODEX_TIMEOUT = 50 * 60_000;
const LIMITS_TIMEOUT = 4 * 60_000;
const USAGE_PROBE = path.join(REPO_ROOT, '.claude/skills/night-shift/scripts/probe-usage.sh');
const REVIEWER = process.env.LANG_REVIEWER || 'gpt-6.3-astra';

/** The run was told to stop, or a model gave nothing: what is done stays, and the next start goes on from it. */
export class Halted extends Error {}

function createGate(size) {
  const waiting = [];
  let free = size;
  return async(task) => {
    if(free) --free;
    else await new Promise((resolve) => waiting.push(resolve));
    try {
      return await task();
    } finally {
      if(waiting.length) waiting.shift()();
      else ++free;
    }
  };
}

/** Runs `task` over the items, at most `size` at a time; the results stand in the items' order. */
export function mapGated(items, size, task) {
  const gate = createGate(size);
  return Promise.all(items.map((item, i) => gate(() => task(item, i))));
}

function runCommand(command, args, {input, timeout, ...options} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {...options, timeout, stdio: ['pipe', 'pipe', 'pipe']});
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', (data) => stdout += data);
    child.stderr.setEncoding('utf8').on('data', (data) => stderr += data);
    child.on('error', reject);
    child.on('close', (code) => resolve({code, stdout, stderr}));
    // * one that ended before it read its input says so by its code
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** The JSON object in an answer. A model may leave a raw line break inside a string, which JSON does not allow. */
export function readAnswer(text) {
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    return JSON.parse(json);
  } catch{
    const strings = /"(?:[^"\\]|\\[\s\S])*"/g;
    const escapes = {'\n': '\\n', '\r': '\\r', '\t': '\\t'};
    return JSON.parse(json.replace(strings, (string) => string.replace(/[\n\r\t]/g, (c) => escapes[c])));
  }
}

const isLimit = (message) => /limit/i.test(message);
const isBusy = (message) => /overloaded|429|529/i.test(message);

export function createModels({dir, log, parallel = 6}) {
  const claudeGate = createGate(parallel), codexGate = createGate(parallel);
  const stopFile = path.join(dir, 'STOP');
  const costFile = path.join(dir, 'cost.json');
  const cost = fs.existsSync(costFile) ? JSON.parse(fs.readFileSync(costFile, 'utf8')) : {calls: 0, dollars: 0};
  // * away from the repository: no project instructions are read into a translator's call
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lang-translate-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('CLAUDE') && name !== 'AI_AGENT'));
  // * the login this run was started under, not the session's own variables
  if(process.env.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = process.env.CLAUDE_CONFIG_DIR;

  const checkStop = () => {
    if(fs.existsSync(stopFile)) throw new Halted(`${stopFile} is there`);
  };

  async function askClaude(system, task) {
    const {stdout, stderr} = await runCommand('claude', [
      '-p', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--effort', 'medium',
      ...(process.env.LANG_TRANSLATOR ? ['--model', process.env.LANG_TRANSLATOR] : []),
      '--system-prompt', system, '--output-format', 'json'
    ], {input: task, env, cwd: emptyDir, timeout: CLAUDE_TIMEOUT});
    let answer;
    try {
      answer = JSON.parse(stdout);
    } catch{
      throw new Error(`${stdout.slice(0, 200)} ${stderr.slice(0, 200)}`);
    }

    cost.dollars += answer.total_cost_usd ?? 0;
    ++cost.calls;
    fs.writeFileSync(costFile, JSON.stringify(cost) + '\n');
    if(answer.is_error) throw new Error(String(answer.result).slice(0, 300));
    return readAnswer(answer.result);
  }

  /** One answer of the translator: a JSON object. It has no tools: everything it may need is in `system` and `task`. */
  async function claude(name, system, task) {
    for(let attempt = 1; attempt <= TRIES; ++attempt) {
      try {
        return await claudeGate(() => {
          checkStop();
          return askClaude(system, task);
        });
      } catch(err) {
        if(err instanceof Halted) throw err;
        log(`${name}: Claude, try ${attempt}: ${err.message.replace(/\s+/g, ' ')}`);
        await sleep(isLimit(err.message) ? 600_000 : isBusy(err.message) ? 90_000 : 10_000);
      }
    }

    throw new Halted(`${name}: Claude gave nothing`);
  }

  /** One answer of the reviewer, which reads the code and the files its prompt names; kept in `out` for the next start. */
  async function codex(name, prompt, {schema, out, accept}) {
    const read = () => {
      const answer = JSON.parse(fs.readFileSync(out, 'utf8'));
      if(!accept(answer)) throw new Error('the answer does not cover the task');
      return answer;
    };

    if(fs.existsSync(out)) {
      try {
        return read();
      } catch{}
    }

    for(let attempt = 1; attempt <= TRIES; ++attempt) {
      const {stdout, stderr} = await codexGate(() => {
        checkStop();
        return runCommand('codex', [
          'exec', '-m', REVIEWER, '-c', 'model_reasoning_effort="high"', '-c', 'project_doc_max_bytes=0', '-s', 'read-only',
          '--ephemeral', '--output-schema', schema, '--json', '-o', out, '-'
        ], {input: prompt, cwd: REPO_ROOT, timeout: CODEX_TIMEOUT});
      });
      try {
        return read();
      } catch(err) {
        const said = (stdout + stderr).slice(-300).replace(/\s+/g, ' ');
        log(`${name}: ${REVIEWER}, try ${attempt}: ${err.message.slice(0, 100)} ${said}`);
        await sleep(isLimit(said) ? 900_000 : 60_000);
      }
    }

    throw new Halted(`${name}: ${REVIEWER} gave nothing`);
  }

  return {claude, codex, checkStop, cost, stop: (why) => fs.writeFileSync(stopFile, why + '\n')};
}

/** How much of the week each of the two subscriptions has used, 0…1; nothing where it does not say. */
async function readClaudeUsage() {
  const configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const {stdout} = await runCommand('bash', [USAGE_PROBE, configDir], {timeout: LIMITS_TIMEOUT});
  const used = parseFloat(stdout);
  return Number.isNaN(used) ? undefined : used;
}

function readCodexUsage() {
  return new Promise((resolve) => {
    const child = spawn('codex', ['app-server'], {stdio: ['pipe', 'pipe', 'ignore'], timeout: 30_000});
    const send = (message) => child.stdin.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n');
    child.on('error', () => resolve(undefined)).on('close', () => resolve(undefined));
    child.stdin.on('error', () => {});
    readline.createInterface({input: child.stdout}).on('line', (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch{
        return;
      }

      if(message.id === 1) {
        send({method: 'initialized'});
        send({id: 2, method: 'account/rateLimits/read'});
      } else if(message.id === 2) {
        const {primary, secondary} = message.result?.rateLimits ?? {};
        // * the longer of its two windows is the week
        const week = [primary, secondary].filter(Boolean).sort((a, b) => b.windowDurationMins - a.windowDurationMins)[0];
        resolve(week && week.usedPercent / 100);
        child.kill();
      }
    });
    send({id: 1, method: 'initialize', params: {clientInfo: {name: 'lang-translate', version: '1'}}});
  });
}

export async function readUsage() {
  const [claude, codex] = await Promise.all([readClaudeUsage().catch(() => undefined), readCodexUsage()]);
  return {claude, codex};
}
