import {AiTonesManager} from '@appManagers/aiTonesManager';
import RECOGNIZED_SPEECH_TONE from '@appManagers/utils/aiTones/recognizedSpeechTone';
import type {TextWithEntities} from '@layer';

const text = (value: string): TextWithEntities.textWithEntities => ({_: 'textWithEntities', text: value, entities: []});

function makeManager(invokeApi: (method: string, params: any) => Promise<any>) {
  const manager = new AiTonesManager();
  const invoke = vi.fn(invokeApi);
  Object.assign(manager as any, {
    apiManager: {invokeApi: invoke},
    appMessagesManager: {getInputEntities: (): undefined => undefined}
  });
  return {manager, invoke};
}

describe('composeMessageWithAi in one of the server\'s own tones', () => {
  test('asks messages.composeMessageWithAI in the default tone by its name, and gives its result', async() => {
    const {manager, invoke} = makeManager(async() => ({
      _: 'messages.composedMessageWithAI',
      result_text: text('the cat'),
      diff_text: text('diff')
    }));
    const result = await manager.composeMessageWithAi({text: text('teh cat'), defaultTone: RECOGNIZED_SPEECH_TONE});
    expect(invoke).toHaveBeenCalledTimes(1);
    const [method, params] = invoke.mock.calls[0];
    expect(method).toBe('messages.composeMessageWithAI');
    expect(params.text).toEqual(text('teh cat'));
    expect(params.tone).toEqual({_: 'inputAiComposeToneDefault', tone: 'voice'});
    expect(params.proofread).toBeFalsy();
    expect(params.translate_to_lang).toBeUndefined();
    expect(params.emojify).toBeFalsy();
    expect(invoke.mock.calls.some(([method]) => method === 'aicompose.getTones')).toBe(false);
    expect(result).toEqual({ok: true, data: {resultText: text('the cat'), diffText: text('diff')}});
  });

  test('tells the Premium limit apart from any other failure, and never throws', async() => {
    const ask = (manager: AiTonesManager) => manager.composeMessageWithAi({text: text('teh cat'), defaultTone: RECOGNIZED_SPEECH_TONE});
    const flood = makeManager(async() => {
      throw {type: 'AICOMPOSE_FLOOD_PREMIUM'};
    });
    expect(await ask(flood.manager)).toEqual({ok: false, isPremiumFlood: true});

    const other = makeManager(async() => {
      throw {type: 'INPUT_TEXT_TOO_LONG'};
    });
    expect(await ask(other.manager)).toEqual({ok: false, isPremiumFlood: false});

    const broken = makeManager(async() => {
      throw new Error('network');
    });
    expect(await ask(broken.manager)).toEqual({ok: false, isPremiumFlood: false});
  });
});
