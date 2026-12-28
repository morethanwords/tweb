import lastItem from '../src/helpers/array/lastItem';
import createSeededRandom from '../src/tests/helpers/seededRandom';
import {chatRow, expect, openIn, sendText, shownTexts, test, type SimWorld} from './sim.helpers';

// SIM_FUZZ=<seed>[-<seed>] runs others than the first
const [first, last = first] = (process.env.SIM_FUZZ ?? '1').split('-').map(Number);
const ROUNDS = 6;
const ACTIONS = 12;

/** Somebody without a browser writes, corrects or deletes something of their own. Only what was written here: whether the browser's own messages have come yet is not the seed's to say */
function act(world: SimWorld, random: (limit: number) => number, text: string): string {
  const [name, peer] = [['bob', 'me'], ['me', 'bob'], ['bob', 'trip'], ['carol', 'trip'], ['me', 'trip']][random(5)];
  const own = world.dc.server.world.history(world.ids[name], world.key(peer)).filter(({content}) => content.fromId === world.ids[name] && /^n\d+$/.test(content.text));
  const message = own.length ? own[random(own.length)] : undefined;
  const kind = random(6);
  if(!message || kind < 3) {
    world.as(name, 'messages.sendMessage', {peer, message: text});
    return `${name} > ${peer}: ${text}`;
  }

  if(kind < 5) {
    const before = message.content.text;
    world.as(name, 'messages.editMessage', {peer, id: message.id, message: text});
    return `${name} > ${peer}: ${before} is now ${text}`;
  }

  world.as(name, 'messages.deleteMessages', {id: [message.id], revoke: true});
  return `${name} > ${peer}: no ${message.content.text}`;
}

const FAULTS: {[name: string]: (world: SimWorld) => void} = {
  drop: ({dc}) => dc.faults.onUpdate({drop: true}),
  twice: ({dc}) => dc.faults.onUpdate({twice: true}),
  behind: ({dc}) => dc.faults.onUpdate({behind: 2}),
  disconnect: ({dc}) => dc.disconnect(),
  salts: ({dc}) => dc.changeSalts(),
  keys: ({dc}) => dc.forgetTempKeys(),
  offline: ({dc}) => {
    dc.setOffline(true);
    setTimeout(() => dc.setOffline(false), 1500);
  }
};

for(let seed = first; seed <= last; ++seed) {
  test(`what is on the screen is what the server has, whatever goes wrong on the way: ${seed}`, async({simWorld}) => {
    const world = await simWorld({
      users: {me: {contacts: ['bob', 'carol']}, bob: {contacts: ['me']}, carol: {}},
      groups: {trip: {title: 'Trip', creator: 'carol', members: ['me', 'bob']}},
      messages: [{from: 'bob', to: 'me', text: 'Hi'}, {from: 'carol', to: 'trip', text: 'Hello all'}]
    });
    const page = await openIn(world, 'Bob');
    const random = createSeededRandom(seed), names = Object.keys(FAULTS);
    const said: string[] = [];
    let count = 0, extra = 0;
    for(let round = 0; round < ROUNDS; ++round) {
      for(let i = 0; i < ACTIONS; ++i) {
        if(!random(4)) {
          const name = names[random(names.length)];
          // a message sent again under new keys is refused with RANDOM_ID_DUPLICATE, a 500 the client repeats for ever: how the real server answers is not known
          if(name === 'keys') await expect(page.locator('.chat.active .bubble.is-sending')).toHaveCount(0, {timeout: 30_000});
          FAULTS[name](world);
          said.push('* ' + name);
        }

        if(!random(6)) {
          const text = `typed ${++count}`;
          said.push(text);
          await sendText(page, text);
        } else said.push(act(world, random, `n${++count}`));
        if(!random(3)) await page.waitForTimeout(random(400));
      }

      const writeMore = (times: number) => {
        for(let i = 0; i < times; ++i) {
          world.as('bob', 'messages.sendMessage', {peer: i % 2 ? 'me' : 'trip', message: `more ${++extra}`});
        }
      };
      // the faults still waiting get their updates: none is pushed to a client that is making itself new keys
      await expect(async() => {
        writeMore(2);
        expect(world.dc.faults.unused).toEqual([]);
      }).toPass({intervals: [1000]});
      // a lost update is found by the next one, and one held back waits for two
      writeMore(4);

      const about = said.join('\n');
      await expect(async() => {
        const shown = await shownTexts(page), sent = world.texts('me', 'bob');
        expect(shown, about).toEqual(sent.slice(-Math.max(shown.length, Math.min(sent.length, 10))));
      }).toPass({timeout: 45_000});
      await expect(page.locator('.chat.active .bubble').and(page.locator('.is-sending, .is-error')), about).toHaveCount(0, {timeout: 30_000});
      await expect(chatRow(page, 'Bob'), about).toContainText(lastItem(world.texts('me', 'bob'))!);
      await expect(chatRow(page, 'Trip'), about).toContainText(lastItem(world.texts('me', 'trip'))!);
      const unread = world.dc.server.world.unread(world.ids.me, world.key('trip')).length;
      await expect(chatRow(page, 'Trip').locator('.dialog-subtitle-badge-unread'), about).toHaveText('' + unread);
    }
  });
}
