#!/usr/bin/env node
import path from 'node:path';
import {readCommand} from './args.mjs';

const USAGE = `Usage: pnpm lang:translate <command> …      (the whole process: docs/agents/translations.md)

Translating many languages, one run folder, every stage taken up again where it stopped:
  start <run> [--langs a,b,…] [--keys <keys.json>]                        (the texts there are; all languages and phrases by default)
  notes <run>                                                             (what new phrases mean in their place, into data/notes.json)
  run <run> [<lang> …] [--screens <English run>] [--languages 3] [--calls 6] [--max-usage 0.75]
  status <run>

Translating one language by hand, or by agents with files:
  prepare <lang> --out <dir> [--chunk 250] [--run <langShotsRunDir>] [--account-screens] [--tm <memory.json>] [--no-fetch]
  prepare <lang> --out <dir> --partition-from <otherLangDir> [--run …] [--tm …]   (chunk NN = the same keys as there)
  prepare <lang> --out <dir> … --approved <key→text.json>   (approved strings: out of the tasks, the model in them, into the pack as they are)
  prepare <lang> --out <dir> --refresh [--run <newRunDir>] [--tm <memory.json>]   (keeps the chunks; run/tm default to the last ones)
  validate <dir> [<chunk>]
  merge <dir> --out <pack.json> [--keep-invalid]
  preview <pack.json> --base <runDir> --out <runDir> [--exec]`;

const OPTIONS = {
  'start': {values: ['langs', 'keys'], switches: [], positional: 1},
  'notes': {values: [], switches: [], positional: 1},
  'run': {values: ['screens', 'languages', 'calls', 'max-usage'], switches: [], positional: Infinity},
  'status': {values: [], switches: [], positional: 1},
  'prepare': {values: ['out', 'chunk', 'run', 'tm', 'partition-from', 'approved'], switches: ['no-fetch', 'refresh', 'account-screens'], positional: 1},
  'validate': {values: [], switches: [], positional: 2},
  'merge': {values: ['out'], switches: ['keep-invalid'], positional: 1},
  'preview': {values: ['base', 'out'], switches: ['exec'], positional: 1}
};

async function main() {
  const {command, rest, flags, fail, file, number, runDir} = readCommand(USAGE, OPTIONS);
  switch(command) {
    case 'start': {
      const {readJson, start, summaryOf} = await import('./run.mjs');
      const dir = runDir();
      console.log(summaryOf(dir, await start({dir, langs: flags.langs?.split(',') ?? [], keys: flags.keys && readJson(file('keys'))})));
      break;
    }

    case 'notes': {
      const {load, writeNotes} = await import('./run.mjs');
      await writeNotes(load(runDir()));
      break;
    }

    case 'run': {
      const {runLanguages} = await import('./runLanguages.mjs');
      const isDone = await runLanguages(runDir(), rest.slice(1), {
        englishScreens: file('screens'),
        languagesAtOnce: number('languages', 3), callsAtOnce: number('calls', 6), maxUsage: number('max-usage', .75, (value) => value <= 1)
      });
      process.exitCode = isDone ? 0 : 1;
      break;
    }

    case 'status': {
      const {showStatus} = await import('./runLanguages.mjs');
      showStatus(runDir());
      break;
    }

    case 'prepare': {
      if(!rest[0] || !flags.out) fail('prepare needs a language code and --out');
      const {prepare} = await import('./prepare.mjs');
      const result = await prepare({
        lang: rest[0],
        out: path.resolve(flags.out),
        chunk: number('chunk'),
        run: file('run'),
        tm: file('tm'),
        fetchExport: !flags['no-fetch'],
        refresh: flags.refresh,
        accountScreens: flags['account-screens'],
        partitionFrom: file('partition-from'),
        approved: file('approved')
      });
      console.log(`${result.keys} keys in ${result.chunks} chunks, ${result.crops} crops → ${result.dir}`);
      if(flags.refresh || flags['partition-from']) console.log(`chunks kept: ${result.added} new keys in new chunks, ${result.gone} keys no longer in the set (kept, marked gone)`);
      if(result.approved) console.log(`approved on the platform, left out of the tasks: ${result.approved} keys${result.approvedDropped.length ? `; not in the English any more, ignored: ${result.approvedDropped.join(', ')}` : ''}`);
      if(result.stale.length) console.log(`their English changed, so their translations were dropped: ${result.stale.join(', ')}`);
      break;
    }

    case 'validate': {
      if(!rest[0]) fail('validate needs the chunks directory');
      const {validate} = await import('./validate.mjs');
      process.exitCode = await validate(path.resolve(rest[0]), rest[1]) ? 0 : 1;
      break;
    }

    case 'merge': {
      if(!rest[0] || !flags.out) fail('merge needs the chunks directory and --out');
      const {merge} = await import('./merge.mjs');
      const result = await merge(path.resolve(rest[0]), path.resolve(flags.out), {keepInvalid: flags['keep-invalid']});
      console.log(`${result.keys} keys → ${result.pack} (${result.bytes} bytes), ${result.stringsFile}`);
      if(result.approved) console.log(`approved strings taken as they are: ${result.approved}${result.approvedBroken.length ? `; with defects (validate lists them): ${result.approvedBroken.join(' ')}` : ''}`);
      if(result.skipped.length) console.log(`left out for errors (${result.skipped.length}): ${result.skipped.join(' ')}`);
      if(result.waiting.length) console.log(`chunks with no output yet: ${result.waiting.join(' ')}`);
      break;
    }

    case 'preview': {
      if(!rest[0] || !flags.base || !flags.out) fail('preview needs the pack, --base and --out');
      const {preview} = await import('./preview.mjs');
      process.exitCode = preview({pack: rest[0], base: path.resolve(flags.base), out: flags.out, exec: flags.exec}) ? 0 : 1;
      break;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
