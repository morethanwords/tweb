import AppNewsManager from '@appManagers/appNewsManager';
import '@helpers/peerIdPolyfill';

// What was done with News's posts is told to the server as the iOS client tells it: in batches a second later, kept on
// this device till the server has taken them (a tab that goes before leaves them to the next), an action going on held
// till it ends, a refusal narrowed down to the event refused, a send the server said nothing about tried again later.

const ME = 100 as PeerId;
const CHANNEL_PEER = (7 as ChatId).toPeerId(true);
const HOUR = 60 * 60e3;
const keyOf = (userId: PeerId) => 'newsEvents:' + userId;

function setup(kept?: any) {
  const manager = new AppNewsManager();
  const disk: Record<string, any> = kept ? {[keyOf(ME)]: kept} : {};
  const storage = {
    get: vi.fn(async(key: string) => disk[key]),
    set: vi.fn(async(values: Record<string, any>) => Object.assign(disk, structuredClone(values)))
  };
  const sent: any[][] = [];
  const answers: Array<() => Promise<unknown>> = [];
  const invokeApi = vi.fn((method: string, params: any, options?: any) => {
    sent.push(params.events.map((event: any) => ({action: event.action, duration_ms: event.duration_ms})));
    const answer = answers.shift();
    return answer ? answer() : Promise.resolve(true);
  });
  Object.assign(manager as any, {
    forYouStorage: storage,
    rootScope: {myId: ME},
    apiManager: {invokeApi},
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel'})},
    timeManager: {getServerTime: () => 1000}
  });

  const report = (action: string, held?: boolean) => manager.reportEvent({peerId: CHANNEL_PEER, mid: 1, action, surface: 'feed'}, held);
  const keptActions = (userId = ME) => (disk[keyOf(userId)]?.events ?? []).map((pending: any) => pending.event.action);
  const refuse = (type = 'PEER_ID_INVALID', code = 400) => answers.push(() => Promise.reject({type, code}));
  return {manager, report, sent, answers, refuse, keptActions, disk, invokeApi};
}

const flush = async(ms = 1000) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe('News events', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('go together a second later, and are kept on the device till the server has taken them', async() => {
    const {report, sent, keptActions} = setup();
    report('open_post');
    report('expand');
    await flush(0);
    expect(keptActions()).toEqual(['open_post', 'expand']);
    expect(sent).toEqual([]);
    await flush();
    expect(sent.map((batch) => batch.map((event) => event.action))).toEqual([['open_post', 'expand']]);
    expect(keptActions()).toEqual([]);
  });

  test('a tab that went before sending leaves them to the next, sent first, a held one untimed', async() => {
    const {report, sent} = setup({
      userId: ME,
      events: [
        {event: {_: 'inputFeedEvent', action: 'open_link', random_id: 'a'}, at: Date.now(), held: true},
        {event: {_: 'inputFeedEvent', action: 'share', random_id: 'b'}, at: Date.now()}
      ]
    });
    report('expand');
    await flush();
    expect(sent).toEqual([[{action: 'open_link', duration_ms: undefined}, {action: 'share', duration_ms: undefined}, {action: 'expand', duration_ms: undefined}]]);
  });

  test('those of a user before, still waiting as another is signed in through the same managers, are neither sent nor kept as the next one\'s', async() => {
    const {manager, report, sent, keptActions} = setup();
    report('before');
    await flush(0);
    expect(keptActions()).toEqual(['before']);
    const NEXT = 200 as PeerId;
    (manager as any).rootScope.myId = NEXT;
    report('next');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['next']);
    expect(keptActions(NEXT)).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('those read for a user as the slot changes hands are not sent as the next one\'s', async() => {
    const {manager, sent, keptActions, disk} = setup({userId: ME, events: [{event: {_: 'inputFeedEvent', action: 'before', random_id: 'b'}, at: Date.now()}]});
    const storage = (manager as any).forYouStorage;
    let release: () => void;
    storage.get.mockImplementationOnce((key: string) => new Promise((resolve) => release = () => resolve(disk[key])));
    (manager as any).scheduleEvents(0);
    await flush(0);
    (manager as any).rootScope.myId = 200 as PeerId;
    release();
    await flush();
    expect(sent).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('a send answered after the slot changed hands is the user before\'s: the next one\'s are sent once read', async() => {
    const NEXT = 200 as PeerId;
    const {manager, report, sent, answers, keptActions, disk} = setup();
    let answer: () => void;
    answers.push(() => new Promise<void>((resolve) => answer = resolve));
    report('before');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['before']);
    (manager as any).rootScope.myId = NEXT;
    disk[keyOf(NEXT)] = {userId: NEXT, events: [{event: {_: 'inputFeedEvent', action: 'next', random_id: 'n'}, at: Date.now()}]};
    answer();
    await flush(0);
    expect(sent.flat().map((event) => event.action)).toEqual(['before', 'next']);
    expect(keptActions(NEXT)).toEqual([]);
    expect(keptActions()).toEqual(['before']);
  });

  test('another user\'s kept events are not sent as this one\'s', async() => {
    const {report, sent} = setup({userId: 5, events: [{event: {_: 'inputFeedEvent', action: 'share', random_id: 'b'}, at: Date.now()}]});
    report('expand');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['expand']);
  });

  test('a held one waits for its end and goes with how long it took; one held an hour goes as lasting an hour', async() => {
    const {manager, report, sent} = setup();
    const id = report('open_link', true);
    report('expand');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['expand']);
    manager.releaseEvent(id, 1234.4);
    await flush();
    expect(sent[1]).toEqual([{action: 'open_link', duration_ms: 1234}]);

    report('open_iv', true);
    await flush(HOUR + 1000);
    expect(sent[2]).toEqual([{action: 'open_iv', duration_ms: HOUR}]);
  });

  test('a hold that runs out while a send is on its way goes once that send is answered', async() => {
    const {report, sent, answers} = setup();
    report('open_iv', true);
    let answer: () => void;
    answers.push(() => new Promise<void>((resolve) => answer = resolve));
    report('expand');
    await flush();
    await flush(HOUR);
    expect(sent.length).toBe(1);
    answer();
    await flush(0);
    await flush(0);
    expect(sent).toEqual([[{action: 'expand', duration_ms: undefined}], [{action: 'open_iv', duration_ms: HOUR}]]);
  });

  test('a refusal halves the batch till the event refused is alone, which goes after its third', async() => {
    const {report, sent, refuse, keptActions} = setup();
    report('a');
    report('b');
    refuse(); // a, b
    refuse(); // a alone
    refuse(); // a alone, twice
    refuse(); // a alone, a third time: given up
    await flush();
    for(let i = 0; i < 5; ++i) await flush(1);
    expect(sent.map((batch) => batch.map((event) => event.action))).toEqual([['a', 'b'], ['a'], ['a'], ['a'], ['b']]);
    expect(keptActions()).toEqual([]);
  });

  test('ACCESS_DENIED drops the batch; no answer is tried again later, the longer the more in a row; a flood wait is waited out', async() => {
    const denied = setup();
    denied.report('a');
    denied.refuse('ACCESS_DENIED', 403);
    await flush();
    expect(denied.sent.length).toBe(1);
    expect(denied.keptActions()).toEqual([]);

    const silent = setup();
    silent.report('a');
    silent.refuse('RPC_CALL_FAIL', 500);
    silent.refuse('RPC_CALL_FAIL', 500);
    await flush();
    expect(silent.sent.length).toBe(1);
    // * tried again by the outbox, not by the request itself, which would send the same batch on and on
    expect(silent.invokeApi.mock.calls[0][2]).toMatchObject({noRetry: true, floodMaxTimeout: 0});
    await flush(2000);
    expect(silent.sent.length).toBe(2);
    await flush(3999);
    expect(silent.sent.length).toBe(2);
    await flush(1);
    expect(silent.sent.length).toBe(3);
    expect(silent.keptActions()).toEqual([]);

    const flood = setup();
    flood.report('a');
    flood.refuse('FLOOD_WAIT_30', 420);
    await flush();
    await flush(29999);
    expect(flood.sent.length).toBe(1);
    await flush(1);
    expect(flood.sent.length).toBe(2);
  });

  test('none an hour old is sent', async() => {
    const {report, sent} = setup({userId: ME, events: [{event: {_: 'inputFeedEvent', action: 'old', random_id: 'o'}, at: Date.now() - HOUR}]});
    report('new');
    await flush();
    expect(sent.flat().map((event) => event.action)).toEqual(['new']);
  });
});
