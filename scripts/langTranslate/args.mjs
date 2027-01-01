import path from 'node:path';

/**
 * `<positional>… --flag value|--flag=value … --switch`: the switches are the flags named in `switches`, which take no
 * value. With `known`, a flag of no other name, or one with no (or an empty) value, is refused: a command that sends what it
 * prepared must not go ahead on a word it did not take.
 */
export function parseArgs(argv, switches = [], known) {
  const flags = {};
  const rest = [];
  for(let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if(!arg.startsWith('--')) {
      rest.push(arg);
      continue;
    }

    const [name, inline] = arg.slice(2).split(/=(.*)/s);
    if(known && !known.includes(name) && !switches.includes(name)) throw new Error(`--${name}: no such option`);
    // * `--apply=false` is no "false": a switch is on by being there, and one given a value is refused, never taken
    if(switches.includes(name) && inline !== undefined) throw new Error(`--${name} takes no value`);
    if(switches.includes(name)) {
      flags[name] = true;
      continue;
    }

    flags[name] = inline ?? argv[++i];
    if(known && (!flags[name] || (inline === undefined && flags[name].startsWith('--')))) throw new Error(`--${name} needs a value`);
  }

  return {rest, flags};
}

/**
 * The command of a tool that has several. `options` names for each the flags that take a value, the switches, and how
 * many positional arguments it takes; anything else ends the process before the command does anything: a word it did not
 * take must not turn into its default.
 */
export function readCommand(usage, options) {
  const fail = (message) => {
    console.error(message ? `${message}\n\n${usage}` : usage);
    process.exit(2);
  };

  const [command, ...argv] = process.argv.slice(2);
  const own = options[command];
  if(!own) fail(command ? `unknown command ${command}` : '');
  let rest, flags;
  try {
    ({rest, flags} = parseArgs(argv, own.switches, own.values));
  } catch(err) {
    fail(`${command}: ${err.message}`);
  }

  if(rest.length > own.positional) fail(`${command}: unexpected ${rest.slice(own.positional).join(' ')}`);
  return {
    command, rest, flags, fail,
    file: (name) => flags[name] && path.resolve(flags[name]),
    number: (name, fallback, isRight = Number.isInteger) => {
      if(flags[name] === undefined) return fallback;
      const value = Number(flags[name]);
      if(!isRight(value) || value <= 0) fail(`--${name}: ${flags[name]} is not a number it takes`);
      return value;
    },
    runDir: () => {
      if(!rest[0]) fail(`${command} needs the run folder`);
      return path.resolve(rest[0]);
    }
  };
}
