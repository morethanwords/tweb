/*
 * The camera and the microphone are asked for once at a time (getStreamCached keeps the ask for a second one). An ask
 * the browser refuses (no access to the device) is the asker's to hear of, through what it awaits: the copy kept for a
 * second ask is no unhandled rejection of its own.
 */
import {describe, expect, it, vi} from 'vitest';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  getCallStream: undefined as (...args: any[]) => Promise<MediaStream>
}));

vi.mock('@lib/calls/helpers/getCallStream', () => ({default: (...args: any[]) => mocks.getCallStream(...args)}));
vi.mock('@lib/calls/helpers/getScreenStream', () => ({default: vi.fn()}));

import getStreamCached from '@lib/calls/helpers/getStreamCached';

describe('a camera or microphone asked for once at a time', () => {
  it('a refused ask is heard of by its asker alone, with no unhandled rejection left behind', async() => {
    const refusal = Object.assign(new Error('Permission denied'), {name: 'NotAllowedError'});
    mocks.getCallStream = () => Promise.reject(refusal);

    const getStream = getStreamCached();
    const unhandled = await collectUnhandledRejections(async() => {
      await expect(getStream({constraints: {audio: true, video: true}, muted: false})).rejects.toBe(refusal);
    });
    expect(unhandled).toEqual([]);
  });

  it('a refused ask is heard of by a second asker waiting on it too', async() => {
    const refusal = Object.assign(new Error('Permission denied'), {name: 'NotAllowedError'});
    const asked = deferred<MediaStream>();
    mocks.getCallStream = () => asked.promise;

    const getStream = getStreamCached();
    const unhandled = await collectUnhandledRejections(async() => {
      const first = getStream({constraints: {audio: true}, muted: false});
      const second = getStream({constraints: {audio: true}, muted: false});
      asked.reject(refusal);
      await expect(first).rejects.toBe(refusal);
      await expect(second).rejects.toBe(refusal);
    });
    expect(unhandled).toEqual([]);
  });

  it('a second ask while the first is under way waits on it, and is asked anew after it', async() => {
    const stream = {id: 'stream'} as MediaStream;
    const asked = deferred<MediaStream>();
    mocks.getCallStream = vi.fn(() => asked.promise);

    const getStream = getStreamCached();
    const first = getStream({constraints: {audio: true}, muted: false});
    const second = getStream({constraints: {audio: true}, muted: false});
    asked.resolve(stream);
    await expect(first).resolves.toBe(stream);
    await expect(second).resolves.toBe(stream);
    expect(mocks.getCallStream).toHaveBeenCalledTimes(1);

    void getStream({constraints: {audio: true}, muted: false});
    expect(mocks.getCallStream).toHaveBeenCalledTimes(2);
  });
});
