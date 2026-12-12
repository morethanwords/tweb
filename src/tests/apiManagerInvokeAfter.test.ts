import apiError from '@/tests/helpers/apiError';
import pause from '@helpers/schedulers/pause';
import deferred from './helpers/deferred';
import {logger} from '@lib/logger';
import type {InvokeApiOptions} from '@types';

type Call = {method: string, params: any, afterMessageId?: string};

function makeAccount(answer: (call: Call, index: number) => Promise<any>) {
  const calls: Call[] = [];
  let msgId = 0;
  const networker = {
    dcId: 2,
    isStopped: () => false,
    attachPromise: () => {},
    wrapApiCall: (method: string, params: any, options: InvokeApiOptions & {messageId?: string}) => {
      const call: Call = {method, params, afterMessageId: options.afterMessageId};
      options.messageId = '' + ++msgId;
      calls.push(call);
      return pause(1).then(() => answer(call, calls.length - 1));
    }
  };

  return {calls, networker};
}

async function makeApiManager(answer: Parameters<typeof makeAccount>[0]) {
  const {calls, networker} = makeAccount(answer);
  const {ApiManager} = await import('@appManagers/apiManager');
  const apiManager = new ApiManager();
  Object.assign(apiManager, {
    baseDcId: 2,
    log: logger('API-TEST'),
    getAccountNumber: () => 1,
    getNetworker: async() => networker
  });

  return {apiManager, calls};
}

function answerText(call: Call) {
  if(call.afterMessageId) throw apiError('MSG_WAIT_FAILED');
  return {_: 'updates', sent: call.params.message};
}

function sendOneAfterAnother(
  apiManager: Awaited<ReturnType<typeof makeApiManager>>['apiManager'],
  first: string | {method: 'messages.sendMedia', params: object, options: InvokeApiOptions},
  second: string
) {
  const firstOptions: InvokeApiOptions = {noErrorBox: true, ...(typeof(first) === 'string' ? {} : first.options)};
  const firstSent = typeof(first) === 'string' ?
    apiManager.invokeApiAfter('messages.sendMessage', {message: first} as any, firstOptions) :
    apiManager.invokeApiAfter(first.method, first.params as any, firstOptions);
  const secondSent = apiManager.invokeApiAfter('messages.sendMessage', {message: second} as any, {
    noErrorBox: true,
    afterMessageId: (firstOptions as any).messageId
  });

  return [firstSent, secondSent];
}

describe('a send after another', () => {
  test('goes on its own once the one before it has failed, and is not failed with its error', async() => {
    const {apiManager, calls} = await makeApiManager(async(call) => {
      if(call.params.message === 'sticker') throw apiError('CHAT_SEND_STICKERS_FORBIDDEN', 403);
      return answerText(call);
    });

    const [sticker, text] = sendOneAfterAnother(apiManager, 'sticker', 'text');

    await expect(sticker).rejects.toMatchObject({type: 'CHAT_SEND_STICKERS_FORBIDDEN'});
    expect(await text).toEqual({_: 'updates', sent: 'text'});
    expect(calls.map(({params, afterMessageId}) => [params.message, !!afterMessageId])).toEqual([
      ['sticker', false],
      ['text', true],
      ['text', false]
    ]);
  });

  test('that waited too long goes again once the one before it is through', async() => {
    const released = deferred<void>();
    const {apiManager, calls} = await makeApiManager(async(call) => {
      if(call.params.message === 'slow') {
        await released.promise;
        return {_: 'updates', sent: 'slow'};
      }

      if(call.afterMessageId) throw apiError('MSG_WAIT_TIMEOUT');
      return {_: 'updates', sent: call.params.message};
    });

    const [slow, next] = sendOneAfterAnother(apiManager, 'slow', 'next');

    await vi.waitFor(() => expect(calls.length).toBe(2));
    await pause(10);
    expect(calls.length).toBe(2);

    released.resolve();
    expect(await slow).toEqual({_: 'updates', sent: 'slow'});
    expect(await next).toEqual({_: 'updates', sent: 'next'});
    expect(calls.map(({params}) => params.message)).toEqual(['slow', 'next', 'next']);
  });
});

describe('a send whose file reference is refused', () => {
  async function sendTrackThenText(renew: (params: {reference: number[]}) => Promise<boolean>) {
    const {apiManager, calls} = await makeApiManager(async(call) => {
      if(call.params.message === 'track') {
        if(call.params.reference[0] === 1) throw apiError('FILE_REFERENCE_EXPIRED');
        return {_: 'updates', sent: 'track'};
      }

      return answerText(call);
    });

    const params = {message: 'track', reference: [1]};
    const renewFileReference = vi.fn(() => renew(params));
    const [track, text] = sendOneAfterAnother(apiManager, {method: 'messages.sendMedia', params, options: {renewFileReference}}, 'text');

    const sentInOrder = () => calls.map(({params, afterMessageId}) => [params.message, !!afterMessageId]);
    return {track, text, renewFileReference, sentInOrder};
  }

  test('goes again with a renewed one first, and the one after it waits for that', async() => {
    const renewed = deferred<void>();
    const {track, text, renewFileReference, sentInOrder} = await sendTrackThenText(async(params) => {
      await renewed.promise;
      params.reference[0] = 2;
      return true;
    });

    await vi.waitFor(() => expect(renewFileReference).toHaveBeenCalledOnce());
    await pause(10);
    expect(sentInOrder()).toEqual([['track', false], ['text', true]]);

    renewed.resolve();
    expect(await track).toEqual({_: 'updates', sent: 'track'});
    expect(await text).toEqual({_: 'updates', sent: 'text'});
    expect(sentInOrder()).toEqual([['track', false], ['text', true], ['track', false], ['text', false]]);
  });

  test('fails with its error when no fresh one comes, and goes no third time; the one after it goes on its own', async() => {
    const refused = await sendTrackThenText(async() => false);
    await expect(refused.track).rejects.toMatchObject({type: 'FILE_REFERENCE_EXPIRED'});
    expect(await refused.text).toEqual({_: 'updates', sent: 'text'});
    expect(refused.sentInOrder()).toEqual([['track', false], ['text', true], ['text', false]]);

    const again = await sendTrackThenText(async() => true);
    await expect(again.track).rejects.toMatchObject({type: 'FILE_REFERENCE_EXPIRED'});
    expect(again.renewFileReference).toHaveBeenCalledOnce();
    expect(again.sentInOrder().filter(([message]) => message === 'track')).toHaveLength(2);
  });
});
