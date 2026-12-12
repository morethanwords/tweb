import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {Message} from '@layer';
import withTimeout from '@helpers/schedulers/withTimeout';


const peerId = (42 as UserId).toPeerId(false);

function setup(fail: (processError: (error: ApiError) => any) => Promise<any>) {
  const manager = new AppMessagesManager();
  const processLocalUpdate = vi.fn((update: any) => (manager as any).onUpdateTranscribedAudio(update));
  (manager as any).resetTranscriptions();
  Object.assign(manager as any, {
    rootScope: {dispatchEvent: vi.fn()},
    apiManager: {
      invokeApiSingleProcess: (o: {processResult: (result: any) => any, processError: (error: ApiError) => any}) => {
        return fail(o.processError).then((result) => result ? o.processResult(result) : result);
      }
    },
    apiUpdatesManager: {processLocalUpdate},
    appPeersManager: {
      getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '0'}),
      getOutputPeer: () => ({_: 'peerUser', user_id: 42}),
      getPeerId: () => peerId
    },
    appMessagesIdsManager: {generateMessageId: (id: number) => id}
  });

  const message = {
    _: 'message',
    id: 9,
    mid: 9,
    peerId,
    peer_id: {_: 'peerUser', user_id: 42},
    pFlags: {},
    date: 0,
    message: ''
  } as Message.message;

  return {manager, message};
}

const settled = (promise: Promise<any>) => withTimeout(
  promise.then((result) => ({result}), (error) => ({error})),
  50,
  'still waiting'
);

describe('waiting for a round video\'s transcription', () => {
  test('a request that fails without an update fails the wait', async() => {
    const {manager, message} = setup((processError) => {
      return Promise.reject({type: 'FLOOD_WAIT_5'}).catch(processError);
    });

    expect(await settled(manager.transcribeAudio(message, true))).toEqual({error: {type: 'FLOOD_WAIT_5'}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });

  test('a transcription the server could not make still gives an empty text', async() => {
    const {manager, message} = setup((processError) => {
      return Promise.reject({type: 'TRANSCRIPTION_FAILED'}).catch(processError);
    });

    const outcome = await settled(manager.transcribeAudio(message, true));
    expect(outcome).toMatchObject({result: {text: ''}});
  });

  test('a scheduled message\'s wait ends with its own transcription, not the history message\'s of the same id', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 77,
      text: ''
    }));

    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const promise = manager.transcribeAudio(scheduled, true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'not mine', transcription_id: 78});
    expect(await settled(promise)).toBe('still waiting');

    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'mine', transcription_id: 77});
    expect(await settled(promise)).toMatchObject({result: {text: 'mine', transcription_id: 77}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });

  test('a scheduled message\'s transcription is said of scheduled messages only, and never rated as the history\'s', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 77,
      text: ''
    }));

    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const promise = manager.transcribeAudio(scheduled, true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'mine', transcription_id: 77});
    expect(await settled(promise)).toMatchObject({result: {text: 'mine'}});

    const events = dispatchEvent.mock.calls.filter(([name]) => name === 'message_transcribed').map(([, event]) => event);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.scheduled === true)).toBe(true);
    expect(manager.canRateTranscription(peerId, 9)).toBe(false);

    dispatchEvent.mockClear();
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'history', transcription_id: 78});
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.not.objectContaining({scheduled: true}));
    expect(manager.canRateTranscription(peerId, 9)).toBe(true);
  });

  test('a scheduled message the server could not transcribe is not said of the history\'s message', async() => {
    const {manager, message} = setup((processError) => {
      return Promise.reject({type: 'TRANSCRIPTION_FAILED'}).catch(processError);
    });

    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    expect(await settled(manager.transcribeAudio(scheduled, true))).toMatchObject({result: {text: ''}});
    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.objectContaining({scheduled: true}));
    expect((manager as any).apiUpdatesManager.processLocalUpdate).not.toHaveBeenCalled();
  });

  test('a request answered at once with the text needs no update', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {},
      transcription_id: 5,
      text: 'done'
    }));

    expect(await settled(manager.transcribeAudio(message, true))).toMatchObject({result: {text: 'done'}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });
});

describe('a scheduled message and the history\'s of the same id, transcribed at once', () => {
  function withSharedRequests(manager: AppMessagesManager) {
    const requests = new Map<string, {answer: (result: any) => void, promise: Promise<any>}>();
    (manager as any).apiManager.invokeApiSingleProcess = (o: {
      params: any,
      options?: {cacheKey?: string},
      processResult: (result: any) => any
    }) => {
      const key = o.options?.cacheKey || JSON.stringify(o.params);
      let request = requests.get(key);
      if(!request) {
        let answer: (result: any) => void;
        const promise = new Promise((resolve) => answer = resolve).then((result) => o.processResult(result));
        requests.set(key, request = {answer, promise});
      }
      return request.promise;
    };
    return requests;
  }

  const answer = (transcription_id: number, text = '') => ({
    _: 'messages.transcribedAudio',
    pFlags: text ? {} : {pending: true},
    transcription_id,
    text
  });

  test('each goes as a request of its own, its answer said of its own message only', async() => {
    const {manager, message} = setup(() => Promise.resolve());
    const requests = withSharedRequests(manager);
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const history = manager.transcribeAudio(message);
    const scheduledResult = manager.transcribeAudio(scheduled);
    expect(requests.size).toBe(2);

    const [historyRequest, scheduledRequest] = [...requests.values()];
    historyRequest.answer(answer(78, 'history'));
    scheduledRequest.answer(answer(77, 'scheduled'));
    expect(await history).toMatchObject({text: 'history'});
    expect(await scheduledResult).toMatchObject({text: 'scheduled'});

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    const events = dispatchEvent.mock.calls.filter(([name]) => name === 'message_transcribed').map(([, event]) => event);
    expect(events).toEqual([
      {peerId, mid: 9, text: 'history', pending: false},
      {peerId, mid: 9, text: 'scheduled', pending: false, scheduled: true}
    ]);
  });

  test('both answered with one transcription: whose it is cannot be told, so it is not the second one\'s', async() => {
    const {manager, message} = setup(() => Promise.resolve());
    const requests = withSharedRequests(manager);
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const history = manager.transcribeAudio(message);
    const scheduledResult = manager.transcribeAudio(scheduled);
    const [historyRequest, scheduledRequest] = [...requests.values()];
    historyRequest.answer(answer(90));
    await history;
    scheduledRequest.answer(answer(90));
    expect(await scheduledResult).toMatchObject({text: '', transcription_id: 0});

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    dispatchEvent.mockClear();
    (manager as any).onUpdateTranscribedAudio({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'done', transcription_id: 90});
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.not.objectContaining({scheduled: true}));
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.objectContaining({text: 'done'}));
  });

  test('a scheduled transcription that finished is still its own: the history\'s request answered with it later takes nothing', async() => {
    const {manager, message} = setup(() => Promise.resolve());
    const requests = withSharedRequests(manager);
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const scheduledResult = manager.transcribeAudio(scheduled);
    [...requests.values()][0].answer(answer(95));
    await scheduledResult;
    (manager as any).onUpdateTranscribedAudio({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'scheduled', transcription_id: 95});

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    dispatchEvent.mockClear();
    const history = manager.transcribeAudio(message);
    [...requests.values()][1].answer(answer(95, 'scheduled'));
    expect(await history).toMatchObject({text: '', transcription_id: 0});
    expect(dispatchEvent).not.toHaveBeenCalledWith('message_transcribed', expect.objectContaining({text: 'scheduled'}));
    expect(manager.canRateTranscription(peerId, 9)).toBe(false);
  });

  test('a history transcription finished at once with no text is still the history\'s for a scheduled request', async() => {
    const {manager, message} = setup(() => Promise.resolve());
    const requests = withSharedRequests(manager);
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const history = manager.transcribeAudio(message);
    [...requests.values()][0].answer({_: 'messages.transcribedAudio', pFlags: {}, transcription_id: 96, text: ''});
    await history;

    const scheduledResult = manager.transcribeAudio(scheduled);
    [...requests.values()][1].answer(answer(96));
    expect(await scheduledResult).toMatchObject({text: '', transcription_id: 0});
    expect((manager as any).scheduledTranscriptionIds.has('96')).toBe(false);
  });
});

describe('a transcription finished before its wait', () => {
  test('the final update processed before the request\'s answer registered the wait still ends it', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 81,
      text: ''
    }));

    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'early', transcription_id: 81});

    expect(await settled(manager.transcribeAudio(message, true))).toMatchObject({result: {text: 'early', transcription_id: 81}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });

  test('every caller sharing the request gets the early result, none left waiting', async() => {
    let answer: (value: any) => void;
    const request = new Promise((resolve) => answer = resolve);
    const {manager, message} = setup(() => request);
    const first = manager.transcribeAudio(message, true);
    const second = manager.transcribeAudio(message, true);

    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'early', transcription_id: 82});
    answer({_: 'messages.transcribedAudio', pFlags: {pending: true}, transcription_id: 82, text: ''});

    expect(await settled(first)).toMatchObject({result: {text: 'early', transcription_id: 82}});
    expect(await settled(second)).toMatchObject({result: {text: 'early', transcription_id: 82}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });

  test('the finished ones nobody waits for are kept a few at most, and not for long', () => {
    const {manager} = setup(() => Promise.resolve());
    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    const now = vi.spyOn(Date, 'now').mockReturnValue(1e6);
    try {
      for(let id = 1; id <= 40; ++id) {
        onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 't', transcription_id: id});
      }

      const kept = (manager as any).finishedTranscriptions as Map<string, unknown>;
      expect(kept.size).toBeLessThanOrEqual(16);
      expect(kept.has('40')).toBe(true);
      expect(kept.has('1')).toBe(false);

      now.mockReturnValue(1e6 + 61e3);
      onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 't', transcription_id: 41});
      expect([...kept.keys()]).toEqual(['41']);
      onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {pending: true}, text: '', transcription_id: 42});
      expect(kept.has('42')).toBe(false);
    } finally {
      now.mockRestore();
    }
  });
});

describe('many transcriptions going on at once', () => {
  test('a scheduled one still going on is never dropped: its final update is said of the scheduled message', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 500,
      text: ''
    }));
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    await manager.transcribeAudio(scheduled);
    for(let i = 0; i < 40; ++i) {
      (manager as any).apiManager.invokeApiSingleProcess = (o: {processResult: (result: any) => any}) => {
        return Promise.resolve(o.processResult({_: 'messages.transcribedAudio', pFlags: {}, transcription_id: 600 + i, text: 'other'}));
      };
      await manager.transcribeAudio({...scheduled, id: 100 + i, mid: 100 + i} as Message.message);
    }

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    dispatchEvent.mockClear();
    (manager as any).onUpdateTranscribedAudio({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'scheduled', transcription_id: 500});
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.objectContaining({text: 'scheduled', scheduled: true}));
    expect(manager.canRateTranscription(peerId, 9)).toBe(false);
    expect((manager as any).pendingTranscriptionScopes.has('500')).toBe(false);
    expect((manager as any).scheduledTranscriptionIds.has('500')).toBe(true);
  });
});

describe('a transcription finished while another request of it was on its way', () => {
  test('a request answered "pending" after the final update, while an earlier one waited, ends with that update', async() => {
    const answers: Array<(result: any) => void> = [];
    const {manager, message} = setup(() => new Promise((resolve) => answers.push(resolve)));
    const pendingAnswer = {_: 'messages.transcribedAudio', pFlags: {pending: true}, transcription_id: 77, text: ''};

    const first = manager.transcribeAudio(message, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    answers[0](pendingAnswer);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const second = manager.transcribeAudio(message, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'done', transcription_id: 77});
    expect(await settled(first)).toMatchObject({result: {text: 'done'}});

    (answers[1] ?? answers[0])(pendingAnswer);
    expect(await settled(second)).toMatchObject({result: {text: 'done', transcription_id: 77}});
    expect((manager as any).waitingTranscriptions.size).toBe(0);
  });
});

describe('the final state is never undone', () => {
  test('a scheduled message\'s request answered "pending" after the final update says the final text', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 90,
      text: 'partial'
    }));
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    await manager.transcribeAudio(scheduled);
    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'final', transcription_id: 90});

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    dispatchEvent.mockClear();
    expect(await manager.transcribeAudio(scheduled)).toMatchObject({text: 'final', transcription_id: 90});
    const events = dispatchEvent.mock.calls.filter(([name]) => name === 'message_transcribed').map(([, event]) => event);
    expect(events).not.toContainEqual(expect.objectContaining({pending: true}));
    expect(events.every((event) => event.text === 'final' && event.scheduled === true)).toBe(true);
  });

  test('a history message\'s request answered "pending" after the final update puts no pending update through', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 91,
      text: 'partial'
    }));
    await manager.transcribeAudio(message);
    const onUpdate = (manager as any).onUpdateTranscribedAudio;
    onUpdate({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'final', transcription_id: 91});

    const processLocalUpdate = (manager as any).apiUpdatesManager.processLocalUpdate as ReturnType<typeof vi.fn>;
    processLocalUpdate.mockClear();
    expect(await manager.transcribeAudio(message)).toMatchObject({text: 'final'});
    expect(processLocalUpdate).not.toHaveBeenCalledWith(expect.objectContaining({pFlags: {pending: true}}));
  });

  test('a reset of the history keeps whose a scheduled transcription still going on is', async() => {
    const {manager, message} = setup(() => Promise.resolve({
      _: 'messages.transcribedAudio',
      pFlags: {pending: true},
      transcription_id: 92,
      text: ''
    }));
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    await manager.transcribeAudio(scheduled);

    (manager as any).resetTranscriptions(true);

    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;
    dispatchEvent.mockClear();
    (manager as any).onUpdateTranscribedAudio({_: 'updateTranscribedAudio', peer: {_: 'peerUser', user_id: 42}, msg_id: 9, pFlags: {}, text: 'scheduled', transcription_id: 92});
    expect(dispatchEvent).toHaveBeenCalledWith('message_transcribed', expect.objectContaining({text: 'scheduled', scheduled: true}));
    expect(manager.canRateTranscription(peerId, 9)).toBe(false);
  });

  test('a later request the server could not make ends the waits of an earlier one of the same message, not another\'s', async() => {
    let answers: ((processError: (error: ApiError) => any) => Promise<any>)[];
    const {manager, message} = setup((processError) => answers.shift()(processError));
    const pending = (id: number) => () => Promise.resolve({_: 'messages.transcribedAudio', pFlags: {pending: true}, transcription_id: id, text: ''});
    const failed = (processError: (error: ApiError) => any) => Promise.reject({type: 'TRANSCRIPTION_FAILED'}).catch(processError);
    const scheduled = {...message, pFlags: {is_scheduled: true}} as Message.message;
    const other = {...message, id: 10, mid: 10} as Message.message;
    answers = [pending(93), pending(94), pending(95)];
    const first = manager.transcribeAudio(message, true);
    const scheduledWait = manager.transcribeAudio(scheduled, true);
    const otherWait = manager.transcribeAudio(other, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await settled(first)).toBe('still waiting');

    answers = [failed];
    expect(await settled(manager.transcribeAudio(message, true))).toMatchObject({result: {text: ''}});
    expect(await settled(first)).toMatchObject({result: {text: '', transcription_id: 0}});
    expect(await settled(scheduledWait)).toBe('still waiting');
    expect(await settled(otherWait)).toBe('still waiting');
  });
});
