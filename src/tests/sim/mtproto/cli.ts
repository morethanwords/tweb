import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {scenarioIds, type Scenario} from '../index.ts';
import {SimDc} from './dc.ts';
import demo from './demo.ts';

// node src/tests/sim/mtproto/cli.ts [--port 9300] [--scenario file.ts] [--log]: a Telegram to open by hand, http://9300.sim.localhost:<dev server>/

async function main() {
  const {values} = parseArgs({options: {port: {type: 'string', default: '9300'}, scenario: {type: 'string'}, log: {type: 'boolean'}}});
  const scenario: Scenario = values.scenario ? (await import(resolve(values.scenario))).default : demo;
  const dc = await new SimDc({scenario, log: values.log ? (...args) => console.log(...args.map((arg) => typeof(arg) === 'object' ? JSON.stringify(arg) : arg)) : undefined})
  .listen(+values.port);

  console.log(`Simulated Telegram on port ${dc.port}: open http://${dc.port}.sim.localhost:<the dev server's port>/, the code is always 12345`);
  const ids = scenarioIds(scenario);
  for(const [name, {phone, firstName}] of Object.entries(scenario.users)) {
    if(phone) console.log(`  ${firstName ?? name} (${ids[name]}): ${phone}`);
  }
}

main();
