// @vitest-environment ./src/tests/domEnv.ts
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {SimDc} from './sim/mtproto/dc.ts';
import {scenarioIds, type Scenario} from './sim/index.ts';
import {installNodeEnv} from './api/nodeEnv';

const scenario: Scenario = {
  users: {me: {phone: '9996620001', contacts: ['bob']}, bob: {}},
  messages: [{from: 'bob', to: 'me', text: 'hello from the box'}]
};
const ids = scenarioIds(scenario);

describe('the client\'s own MTProto against the simulated data centre', () => {
  let dc: SimDc, invoke: (method: string, params?: any) => Promise<any>;
  const updates: any[] = [];

  beforeAll(async() => {
    // the client goes on connecting after the last test: a line of its log while the worker closes fails the whole run
    for(const name of ['log', 'debug', 'info', 'warn', 'error'] as const) vi.spyOn(console, name).mockImplementation(() => {});
    dc = await new SimDc({scenario}).listen();
    installNodeEnv();
    vi.doMock('@config/simulator', async(importOriginal) => ({...await importOriginal<typeof import('@config/simulator')>(), SIM_PORT: dc.port}));
    const saved = dc.signIn(ids.me);
    const {createTestClient} = await import('./api/harness');
    const client = await createTestClient({
      seed: {userId: ids.me, dcId: 2, authKeys: {2: {key: JSON.parse(saved.dc2_auth_key), salt: JSON.parse(saved.dc2_server_salt)}}}
    });
    const original = client.managers.apiUpdatesManager.processUpdateMessage;
    client.managers.apiUpdatesManager.processUpdateMessage = function(this: any, message: any, ...args: any[]) {
      updates.push(message);
      return (original as any).call(this, message, ...args);
    } as any;
    // hooked first: attach() takes the function as it is then
    client.managers.apiUpdatesManager.attach();
    invoke = (method, params = {}) => client.apiManager.invokeApi(method as any, params);
  }, 90_000);

  afterAll(() => dc?.close());

  const bob = () => ({_: 'inputPeerUser', user_id: ids.bob, access_hash: dc.server.world.accessHash(ids.me, `u${ids.bob}`)});

  it('makes a temporary key, binds it and gets an answer', async() => {
    const history = await invoke('messages.getHistory', {peer: bob(), offset_id: 0, offset_date: 0, add_offset: 0, limit: 10, max_id: 0, min_id: 0, hash: 0});
    expect(history.messages.map(({message}: any) => message)).toEqual(['hello from the box']);
    expect(dc.calls.map(({method}) => method)).toContain('auth.bindTempAuthKey');
    expect(dc.errors).toEqual([]);
  }, 60_000);

  it('is pushed what another writes', async() => {
    await vi.waitFor(() => expect(dc.calls.map(({method}) => method)).toContain('updates.getState'), 10_000);
    const session = dc.server.connect(ids.bob);
    session.invoke('messages.sendMessage', {
      peer: {_: 'inputPeerUser', user_id: ids.me, access_hash: dc.server.world.accessHash(ids.bob, `u${ids.me}`)}, message: 'pushed', random_id: '1'
    });
    await vi.waitFor(() => expect(updates.some(({message}) => message === 'pushed')).toBe(true), 10_000);
  }, 20_000);

  it('takes an answer that comes twice, and one that comes late', async() => {
    const ask = () => invoke('users.getUsers', {id: [{_: 'inputUserSelf'}]});
    dc.faults.onCall({match: 'users.getUsers', answerTwice: true}).onCall({match: 'users.getUsers', answerAfter: 300});
    for(let i = 0; i < 3; ++i) expect((await ask()).map(({id}: any) => +id)).toEqual([ids.me]);
    expect(dc.faults.unused).toEqual([]);
    expect(dc.errors).toEqual([]);
  }, 20_000);

  it('goes on with an exchange of keys over another connection', async() => {
    const started = dc.exchanges.size, {connections} = dc.counts;
    const timer = setInterval(() => {
      if(dc.exchanges.size === started) return;
      clearInterval(timer);
      dc.disconnect();
    });
    dc.forgetTempKeys();
    expect((await invoke('users.getUsers', {id: [{_: 'inputUserSelf'}]})).map(({id}: any) => +id)).toEqual([ids.me]);
    expect(dc.exchanges.size).toBeGreaterThan(started);
    expect(dc.counts.connections).toBeGreaterThan(connections);
    expect(dc.errors).toEqual([]);
  }, 60_000);

  it('gets over a changed salt, a lost connection and forgotten temporary keys', async() => {
    const ask = async() => (await invoke('messages.getHistory', {
      peer: bob(), offset_id: 0, offset_date: 0, add_offset: 0, limit: 1, max_id: 0, min_id: 0, hash: 0
    })).messages[0].message;
    const last = dc.server.world.topMessage(ids.me, `u${ids.bob}`)!.content.text;
    const count = (name: string) => dc.calls.filter(({method}) => method === name).length;
    // each has to have done something: the client learns the new salt, connects anew, makes another temporary key
    const {badSalts, connections} = dc.counts;
    dc.changeSalts();
    expect(await ask()).toBe(last);
    expect(dc.counts.badSalts).toBeGreaterThan(badSalts);
    dc.disconnect();
    expect(await ask()).toBe(last);
    expect(dc.counts.connections).toBeGreaterThan(connections);
    const binds = count('auth.bindTempAuthKey');
    dc.forgetTempKeys();
    expect(await ask()).toBe(last);
    expect(count('auth.bindTempAuthKey')).toBeGreaterThan(binds);
    expect(dc.errors).toEqual([]);
  }, 60_000);
});
