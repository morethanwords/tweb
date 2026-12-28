import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Decompress, gzipSync} from 'fflate';
import gzipUncompress from '@helpers/gzipUncompress';
import {
  P2P_SIGNALING_INCOMING_COUNTERS_KEPT,
  P2P_SIGNALING_MAX_INFLATED_BYTES
} from '@lib/calls/constants';
import P2PCallStats, {
  getSignalBars,
  P2P_STATS_INTERVAL_MS,
  P2P_STATS_LOG_MAX_BYTES,
  P2PNetworkState,
  serializeStatsLog
} from '@lib/calls/p2P/callStats';
import P2PConnectionRecovery, {
  P2P_CALLEE_RESTART_DELAY_MS,
  P2P_ICE_DISCONNECTED_RESTART_DELAY_MS,
  P2P_ICE_RESTART_MIN_INTERVAL_MS,
  P2P_ICE_RESTART_RETRY_MS,
  P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS
} from '@lib/calls/p2P/connectionRecovery';
import watchLowBattery, {isBatteryLevelLow} from '@lib/calls/p2P/lowBattery';
import P2PEncryptor from '@lib/calls/p2P/p2PEncryptor';
import createSeededRandom from '@/tests/helpers/seededRandom';

describe('P2P signaling inflate bound', () => {
  it('inflates a legitimate payload', () => {
    const payload = new TextEncoder().encode(JSON.stringify({'@type': 'Candidates', candidates: []}));
    const out = gzipUncompress(gzipSync(payload), false, P2P_SIGNALING_MAX_INFLATED_BYTES) as Uint8Array;
    expect(new TextDecoder().decode(out)).toBe(new TextDecoder().decode(payload));
  });

  it('refuses a payload that inflates past the tgcalls limit', () => {
    const bomb = gzipSync(new Uint8Array(P2P_SIGNALING_MAX_INFLATED_BYTES + 1));
    expect(bomb.length).toBeLessThan(16 * 1024);
    expect(() => gzipUncompress(bomb, false, P2P_SIGNALING_MAX_INFLATED_BYTES)).toThrow('GZIP_MAX_SIZE_EXCEEDED');
  });

  it('stops inflating once past the limit, the rest of the input unread', () => {
    const bomb = gzipSync(new Uint8Array(64 * 1024 * 1024));
    const push = vi.spyOn(Decompress.prototype, 'push');
    try {
      expect(() => gzipUncompress(bomb, false, 1024 * 1024)).toThrow('GZIP_MAX_SIZE_EXCEEDED');
      const read = push.mock.calls.reduce((sum, [chunk]) => sum + chunk.length, 0);
      expect(read).toBeLessThan(bomb.length / 2);
    } finally {
      push.mockRestore();
    }
  });

  it('inflates what is longer than one read whole', () => {
    // bytes that do not repeat, so the packed data takes several reads
    const random = createSeededRandom(1);
    const data = new Uint8Array(100 * 1024).map(() => random(256));
    const packed = gzipSync(data);
    expect(packed.length).toBeGreaterThan(64 * 1024);
    // * `toEqual` goes through them one by one, most of a second of work
    expect(Buffer.compare(gzipUncompress(packed, false, data.length) as Uint8Array, data)).toBe(0);
  });

  it('does not size its output by the trailer the peer wrote', () => {
    const data = gzipSync(new Uint8Array(64 * 1024));
    data.set([0xff, 0xff, 0xff, 0x7f], data.length - 4);
    const out = gzipUncompress(data, false, P2P_SIGNALING_MAX_INFLATED_BYTES) as Uint8Array;
    expect(out.length).toBe(64 * 1024);
  });

  it('rejects an encrypted packet above the tgcalls size cap before decrypting', async() => {
    const encryptor = new P2PEncryptor(true, new Uint8Array(256).fill(1));
    await expect(encryptor.decryptRawPacket(new Uint8Array(128 * 1024 + 1))).resolves.toBeUndefined();
  });
});

describe('P2PEncryptor replay window', () => {
  const KEY = new Uint8Array(256).map((_, i) => (i * 7 + 3) & 0xff);
  const PAYLOAD = new TextEncoder().encode('{"@type":"MediaState"}');
  const PAYLOAD_BYTES = Array.from(PAYLOAD);

  function makePair() {
    return {caller: new P2PEncryptor(true, KEY), callee: new P2PEncryptor(false, KEY)};
  }

  async function packetWithSeq(encryptor: P2PEncryptor, seq: number) {
    (encryptor as any).counter = seq - 1;
    return (await encryptor.encryptRawPacket(PAYLOAD)).bytes;
  }

  function register(encryptor: P2PEncryptor, counter: number): boolean {
    return (encryptor as any).registerIncomingCounter(counter);
  }

  // WebCrypto hands back typed arrays of Node's realm, jsdom's `Uint8Array` is
  // another — compare contents, not constructors.
  async function decrypt(encryptor: P2PEncryptor, packet: Uint8Array) {
    const decrypted = await encryptor.decryptRawPacket(packet);
    return decrypted && Array.from(decrypted);
  }

  it('decrypts a packet once and refuses its replay', async() => {
    const {caller, callee} = makePair();
    const packet = await packetWithSeq(caller, 1);

    expect(await decrypt(callee, packet)).toEqual(PAYLOAD_BYTES);
    expect(await decrypt(callee, packet)).toBeUndefined();
  });

  it('takes an out-of-order packet inside the window and refuses one that fell out', async() => {
    const {caller, callee} = makePair();
    const window = P2P_SIGNALING_INCOMING_COUNTERS_KEPT;

    for(let seq = 1; seq <= window + 6; ++seq) {
      expect(await decrypt(callee, await packetWithSeq(caller, seq))).toEqual(PAYLOAD_BYTES);
    }

    expect(await decrypt(callee, await packetWithSeq(caller, 200))).toEqual(PAYLOAD_BYTES);
    expect(register(callee, 7)).toBe(false);
    expect(register(callee, 200 - window + 1)).toBe(true);
    expect(register(callee, 200 - window)).toBe(false);
  });

  it('keeps the window sorted and bounded', () => {
    const {callee} = makePair();
    const window = P2P_SIGNALING_INCOMING_COUNTERS_KEPT;
    const list = (callee as any).largestIncomingCounters as number[];

    // * one expect for them all: one for each pair at each step is 300 thousand of them, seconds of the test's time
    const broken: number[] = [];
    for(let i = 0; i < 10000; ++i) {
      const counter = 1 + ((i * 37) % 9973);
      const accepted = register(callee, counter);
      if(
        (accepted && !list.includes(counter)) ||
        list.length > window ||
        list.some((kept, j) => j > 0 && list[j - 1] >= kept)
      ) broken.push(counter);
    }
    expect(broken).toEqual([]);

    const largest = list[list.length - 1];
    for(const counter of list) {
      expect(counter + window).toBeGreaterThan(largest);
    }
    for(const counter of [...list]) {
      expect(register(callee, counter)).toBe(false);
    }
  });
});

describe('P2P low battery', () => {
  function makeBattery(level: number, charging: boolean) {
    return Object.assign(new EventTarget(), {level, charging});
  }

  it('is below 10% and not charging', () => {
    expect(isBatteryLevelLow({level: 0.09, charging: false})).toBe(true);
    expect(isBatteryLevelLow({level: 0.1, charging: false})).toBe(false);
    expect(isBatteryLevelLow({level: 0.05, charging: true})).toBe(false);
  });

  it('reports changes until unsubscribed', async() => {
    const battery = makeBattery(0.5, false);
    const onChange = vi.fn();
    const stop = watchLowBattery(onChange, async() => battery);
    await Promise.resolve();
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();

    battery.level = 0.05;
    battery.dispatchEvent(new Event('levelchange'));
    expect(onChange).toHaveBeenLastCalledWith(true);

    battery.charging = true;
    battery.dispatchEvent(new Event('chargingchange'));
    expect(onChange).toHaveBeenLastCalledWith(false);

    stop();
    battery.charging = false;
    battery.dispatchEvent(new Event('chargingchange'));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('reports a battery that is already low', async() => {
    const onChange = vi.fn();
    watchLowBattery(onChange, async() => makeBattery(0.03, false));
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(true));
  });

  it('stays quiet where the Battery Status API is missing or late', async() => {
    const onChange = vi.fn();
    watchLowBattery(onChange, undefined)();

    const stop = watchLowBattery(onChange, async() => makeBattery(0.03, false));
    stop();
    await Promise.resolve();
    await Promise.resolve();

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('P2P call stats', () => {
  type Stat = Record<string, unknown> & {id: string, type: string};

  function makeReport(stats: Stat[]): RTCStatsReport {
    return new Map(stats.map((stat) => [stat.id, stat])) as unknown as RTCStatsReport;
  }

  function chromeReport(over: {pair?: Partial<Stat>, local?: Partial<Stat>, remote?: Partial<Stat>} = {}) {
    return makeReport([
      {id: 'T', type: 'transport', selectedCandidatePairId: 'CP'},
      {id: 'CP', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R', availableOutgoingBitrate: 250000, ...over.pair},
      {id: 'L', type: 'local-candidate', candidateType: 'relay', protocol: 'udp', address: '203.0.113.5', port: 3478, ...over.local},
      {id: 'R', type: 'remote-candidate', candidateType: 'srflx', protocol: 'udp', address: '2001:db8::7', port: 61000, ...over.remote}
    ]);
  }

  const log = Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()}) as any;

  describe('signal bars', () => {
    it('measure the send bandwidth against 16 kbps for audio, 600 kbps with the camera on', () => {
      expect([0, 4, 8, 15.9, 16, 100].map((kbps) => getSignalBars(kbps, false))).toEqual([0, 1, 2, 3, 4, 4]);
      expect([0, 150, 300, 599, 600, 2000].map((kbps) => getSignalBars(kbps, true))).toEqual([0, 1, 2, 3, 4, 4]);
      expect(getSignalBars(-5, false)).toBe(0);
      expect(getSignalBars(NaN, true)).toBe(0);
    });
  });

  describe('stats log', () => {
    const connection: P2PNetworkState['connection'] = {
      local: {type: 'local', protocol: 'udp', address: '192.168.1.2:50000'},
      remote: {type: 'stun', protocol: 'udp', address: '[2001:db8::1]:40000'}
    };
    const route = {local: 'p2p', remote: 'turn'};

    it('is the native JSON: coalesced network records with relative string times, kbps bitrates', () => {
      const json = serializeStatsLog([
        {timestamp: 1000, record: {isConnected: false, isFailed: false}},
        {timestamp: 1002, record: {isConnected: false, isFailed: false, route, connection}},
        {timestamp: 2500, record: {isConnected: true, isFailed: false, route, connection}},
        {timestamp: 9000, record: {isConnected: false, isFailed: true, route, connection}}
      ], [30, 45]);

      const network = '"network":{"local":{"address":"192.168.1.2:50000","protocol":"udp","type":"local"},' +
        '"remote":{"address":"[2001:db8::1]:40000","protocol":"udp","type":"stun"}}';
      expect(json).toBe(
        '{"bitrate":[{"b":30},{"b":45}],"network":[' +
        `{"c":0,"local":"p2p",${network},"remote":"turn","t":"0"},` +
        `{"c":1,"local":"p2p",${network},"remote":"turn","t":"1498"},` +
        `{"c":0,"failed":1,"local":"p2p",${network},"remote":"turn","t":"7998"}` +
        ']}'
      );
    });

    it('keeps within 16 KB by shedding the oldest bitrate records', () => {
      const bitrate = Array.from({length: 5000}, (_, index) => index);
      const json = serializeStatsLog([
        {timestamp: 0, record: {isConnected: false, isFailed: false}},
        {timestamp: 100, record: {isConnected: true, isFailed: false, route, connection}}
      ], bitrate, P2P_STATS_LOG_MAX_BYTES);

      expect(json.length).toBeLessThanOrEqual(P2P_STATS_LOG_MAX_BYTES);
      const parsed = JSON.parse(json);
      expect(parsed.network).toHaveLength(2);
      expect(parsed.bitrate.at(-1)).toEqual({b: 4999});
      expect(parsed.bitrate.length).toBeGreaterThan(1000);
    });
  });

  describe('stats polling', () => {
    beforeEach(() => {
      vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']});
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function makeStats(getStats: () => Promise<RTCStatsReport>, hasVideo = false) {
      const onSignalBars = vi.fn();
      const stats = new P2PCallStats({getStats, hasVideo: () => hasVideo, onSignalBars, log});
      stats.start();
      return {onSignalBars, stats};
    }

    it('samples the selected pair once a second: bandwidth, route and candidates', async() => {
      const getStats = vi.fn(async() => chromeReport());
      const {onSignalBars, stats} = makeStats(getStats);
      stats.setConnected(true);

      await vi.advanceTimersByTimeAsync(P2P_STATS_INTERVAL_MS);

      expect(getStats).toHaveBeenCalledTimes(1);
      expect(onSignalBars).toHaveBeenCalledWith(4);
      const parsed = JSON.parse(stats.getReport().json);
      expect(parsed.bitrate).toEqual([{b: 250}]);
      expect(parsed.network.at(-1)).toEqual({
        c: 1,
        local: 'turn',
        network: {
          local: {address: '203.0.113.5:3478', protocol: 'udp', type: 'relay'},
          remote: {address: '[2001:db8::7]:61000', protocol: 'udp', type: 'stun'}
        },
        remote: 'p2p',
        t: expect.any(String)
      });
    });

    it('measures video calls against 600 kbps', async() => {
      const {onSignalBars} = makeStats(async() => chromeReport(), true);

      await vi.advanceTimersByTimeAsync(P2P_STATS_INTERVAL_MS);

      expect(onSignalBars).toHaveBeenCalledWith(1);
    });

    it('logs what the pair sent, but shows no bars, where the browser has no bandwidth estimate', async() => {
      let bytesSent = 0;
      let timestamp = 0;
      const getStats = vi.fn(async() => {
        bytesSent += 5000;
        timestamp += 1000;
        return makeReport([
          {id: 'CP', type: 'candidate-pair', selected: true, localCandidateId: 'L', remoteCandidateId: 'R', bytesSent, timestamp},
          {id: 'L', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '10.0.0.2', port: 5000},
          {id: 'R', type: 'remote-candidate', candidateType: 'prflx', protocol: 'udp', address: '10.0.0.3', port: 6000}
        ]);
      });
      const {onSignalBars, stats} = makeStats(getStats);

      await vi.advanceTimersByTimeAsync(P2P_STATS_INTERVAL_MS * 2);

      expect(JSON.parse(stats.getReport().json).bitrate).toEqual([{b: 40}]);
      expect(onSignalBars).not.toHaveBeenCalled();
    });

    it('reports no bars before a candidate pair is selected', async() => {
      const getStats = vi.fn(async() => makeReport([
        {id: 'CP', type: 'candidate-pair', state: 'in-progress', localCandidateId: 'L', remoteCandidateId: 'R'}
      ]));
      const {onSignalBars, stats} = makeStats(getStats);

      await vi.advanceTimersByTimeAsync(P2P_STATS_INTERVAL_MS * 3);

      expect(getStats).toHaveBeenCalled();
      expect(onSignalBars).not.toHaveBeenCalled();
      expect(JSON.parse(stats.getReport().json).bitrate).toEqual([]);
    });

    it('marks a given-up transport failed and stops polling when stopped', async() => {
      const getStats = vi.fn(async() => chromeReport());
      const {stats} = makeStats(getStats);
      stats.addEvent('ice failed');
      stats.setFailed();
      stats.stop();
      await vi.advanceTimersByTimeAsync(P2P_STATS_INTERVAL_MS * 3);

      expect(getStats).not.toHaveBeenCalled();
      const report = stats.getReport();
      expect(JSON.parse(report.json).network.at(-1)).toMatchObject({c: 0, failed: 1});
      expect(report.text).toContain('ice failed');
      expect(report.text).toContain('"failed":1');
    });
  });
});

describe('P2P transport recovery', () => {
  function makeRecovery(options: {isOutgoing?: boolean, restartResult?: () => boolean} = {}) {
    const windowTarget = new EventTarget();
    const networkInformation = Object.assign(new EventTarget(), {type: 'wifi', effectiveType: '4g'});
    const restart = vi.fn((_trigger: string) => options.restartResult ? options.restartResult() : true);
    const giveUp = vi.fn();
    const events: string[] = [];
    const recovery = new P2PConnectionRecovery({
      isOutgoing: options.isOutgoing ?? true,
      log: Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()}) as any,
      restart,
      giveUp,
      onEvent: (event) => events.push(event),
      now: () => Date.now(),
      windowTarget,
      networkInformation
    });
    recovery.start();
    return {events, giveUp, networkInformation, recovery, restart, windowTarget};
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('restart triggers', () => {
    it('restarts at once when ICE fails on the caller', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('checking');
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');

      expect(restart).toHaveBeenCalledTimes(1);
      expect(restart).toHaveBeenCalledWith('ice-failed');
    });

    it('restarts a disconnect only once it has lasted 2 s', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('disconnected');

      vi.advanceTimersByTime(P2P_ICE_DISCONNECTED_RESTART_DELAY_MS - 1);
      expect(restart).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(restart).toHaveBeenCalledWith('ice-disconnected');
    });

    it('leaves a disconnect that heals within 2 s alone', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('disconnected');
      vi.advanceTimersByTime(1500);
      recovery.setIceConnectionState('connected');
      vi.advanceTimersByTime(10000);

      expect(restart).not.toHaveBeenCalled();
    });

    it('restarts when the browser comes back online, even over a pair ICE still calls connected', () => {
      const {recovery, restart, windowTarget} = makeRecovery();
      recovery.setIceConnectionState('connected');

      windowTarget.dispatchEvent(new Event('online'));

      expect(restart).toHaveBeenCalledWith('online');
    });

    it('ignores the network before ICE has begun', () => {
      const {networkInformation, restart, windowTarget} = makeRecovery();

      windowTarget.dispatchEvent(new Event('online'));
      networkInformation.dispatchEvent(new Event('change'));
      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS * 2);

      expect(restart).not.toHaveBeenCalled();
    });

    it('restarts on a network change only while ICE is not connected', () => {
      const {networkInformation, recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      networkInformation.dispatchEvent(new Event('change'));
      expect(restart).not.toHaveBeenCalled();

      recovery.setIceConnectionState('disconnected');
      networkInformation.type = 'cellular';
      networkInformation.dispatchEvent(new Event('change'));
      expect(restart).toHaveBeenCalledWith('network-change');
    });

    it('lets a first connection that is still checking finish its checks', () => {
      const {networkInformation, recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('checking');

      networkInformation.dispatchEvent(new Event('change'));
      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS * 2);

      expect(restart).not.toHaveBeenCalled();
    });

    it('takes an estimate update on the same network for no switch where the type is known', () => {
      const {networkInformation, recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      networkInformation.dispatchEvent(new Event('change'));
      recovery.setIceConnectionState('disconnected');

      networkInformation.dispatchEvent(new Event('change'));
      expect(restart).not.toHaveBeenCalled();

      networkInformation.type = 'cellular';
      networkInformation.dispatchEvent(new Event('change'));
      expect(restart).toHaveBeenCalledWith('network-change');
    });

    it('restarts on a failed peer connection too, once', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      recovery.setConnectionState('failed');

      expect(restart).toHaveBeenCalledTimes(1);
    });
  });

  describe('throttling', () => {
    it('restarts at most once per 5 s while the transport is down', () => {
      const {recovery, restart, windowTarget} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      expect(restart).toHaveBeenCalledTimes(1);

      recovery.setIceConnectionState('checking');
      vi.advanceTimersByTime(1000);
      recovery.setIceConnectionState('failed');
      windowTarget.dispatchEvent(new Event('online'));
      expect(restart).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS - 1000 - 1);
      expect(restart).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(restart).toHaveBeenCalledTimes(2);
    });

    it('keeps restarting every 5 s while ICE stays failed, but lets a check run', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      expect(restart).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS);
      expect(restart).toHaveBeenCalledTimes(3);

      recovery.setIceConnectionState('checking');
      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS * 3);
      expect(restart).toHaveBeenCalledTimes(3);
    });

    it('drops a scheduled restart when the transport recovers, and restarts at once on the next failure', () => {
      const {recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      recovery.setIceConnectionState('checking');
      recovery.setIceConnectionState('failed');
      expect(restart).toHaveBeenCalledTimes(1);

      recovery.setIceConnectionState('connected');
      vi.advanceTimersByTime(P2P_ICE_RESTART_MIN_INTERVAL_MS * 2);
      expect(restart).toHaveBeenCalledTimes(1);

      recovery.setIceConnectionState('failed');
      expect(restart).toHaveBeenCalledTimes(2);
    });

    it('asks again shortly when the connection cannot restart right now', () => {
      let canRestart = false;
      const {recovery, restart} = makeRecovery({restartResult: () => canRestart});
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      expect(restart).toHaveBeenCalledTimes(1);

      canRestart = true;
      vi.advanceTimersByTime(P2P_ICE_RESTART_RETRY_MS);
      expect(restart).toHaveBeenCalledTimes(2);
      expect(recovery.restarts).toBe(1);
    });
  });

  describe('the callee', () => {
    it('waits for the caller before restarting on an ICE failure', () => {
      const {recovery, restart} = makeRecovery({isOutgoing: false});
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      expect(restart).not.toHaveBeenCalled();

      vi.advanceTimersByTime(P2P_CALLEE_RESTART_DELAY_MS);
      expect(restart).toHaveBeenCalledWith('ice-failed');
    });

    it('lets the caller\'s restart stand in for its own', () => {
      const {recovery, restart} = makeRecovery({isOutgoing: false});
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      vi.advanceTimersByTime(500);

      recovery.onRemoteRestart();
      vi.advanceTimersByTime(P2P_CALLEE_RESTART_DELAY_MS * 2);
      expect(restart).not.toHaveBeenCalled();
    });

    it('restarts at once on its own network change', () => {
      const {recovery, restart, windowTarget} = makeRecovery({isOutgoing: false});
      recovery.setIceConnectionState('connected');

      windowTarget.dispatchEvent(new Event('online'));

      expect(restart).toHaveBeenCalledWith('online');
    });
  });

  describe('giving up', () => {
    it('gives a call that never connected 20 s of failure', () => {
      const {giveUp, recovery} = makeRecovery();
      recovery.setIceConnectionState('checking');
      recovery.setIceConnectionState('failed');

      vi.advanceTimersByTime(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS - 1);
      expect(giveUp).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(giveUp).toHaveBeenCalledTimes(1);
    });

    it('does not give up a call that connects within those 20 s', () => {
      const {giveUp, recovery} = makeRecovery();
      recovery.setIceConnectionState('failed');
      vi.advanceTimersByTime(10000);
      recovery.setIceConnectionState('connected');
      vi.advanceTimersByTime(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS);

      expect(giveUp).not.toHaveBeenCalled();
    });

    it('leaves a call that did connect to the controller\'s reconnect timeout', () => {
      const {giveUp, recovery} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      vi.advanceTimersByTime(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS * 3);

      expect(giveUp).not.toHaveBeenCalled();
    });

    it('ends the call at once when DTLS fails over a connected ICE path', () => {
      const {giveUp, recovery, restart} = makeRecovery();
      recovery.setIceConnectionState('connected');

      recovery.setConnectionState('failed', 'connected');

      expect(giveUp).toHaveBeenCalledTimes(1);
      expect(restart).not.toHaveBeenCalled();
    });
  });

  describe('stop', () => {
    it('removes its listeners and timers', () => {
      const {giveUp, networkInformation, recovery, restart, windowTarget} = makeRecovery();
      recovery.setIceConnectionState('failed');
      recovery.setIceConnectionState('checking');
      recovery.setIceConnectionState('failed');
      restart.mockClear();

      recovery.stop();
      windowTarget.dispatchEvent(new Event('online'));
      networkInformation.dispatchEvent(new Event('change'));
      recovery.setIceConnectionState('disconnected');
      vi.advanceTimersByTime(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS * 2);

      expect(restart).not.toHaveBeenCalled();
      expect(giveUp).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('reports what it did to the call log', () => {
      const {events, recovery} = makeRecovery();
      recovery.setIceConnectionState('connected');
      recovery.setIceConnectionState('failed');
      recovery.setIceConnectionState('connected');

      expect(events).toEqual([
        'ICE failed',
        'ICE restarted {"trigger":"ice-failed","restarts":1}',
        'transport recovered {"iceConnectionState":"connected","restarts":1}'
      ]);
    });
  });
});
