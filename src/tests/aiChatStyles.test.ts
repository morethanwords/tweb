import '@helpers/peerIdPolyfill';
import {AiTonesManager} from '@appManagers/aiTonesManager';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {AiComposeTone, DraftMessage, InputAiComposeStyle} from '@layer';
import type {State} from '@config/state';
import draftsAreEqual from '@appManagers/utils/drafts/draftsAreEqual';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {createDraftsManager} from '@/tests/helpers/draftUpdates';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {catchUpdates} from '@/tests/helpers/startManager';
import {draftMessage} from '@/tests/helpers/drafts';
import {getAiSendStyleOfChatStyle, isSameAiSendStyle} from '@components/chat/aiSendStyles';

const MY_ID = (1 as UserId).toPeerId(false);
const CHAT_ID = (42 as UserId).toPeerId(false);
const OTHER_ID = (43 as UserId).toPeerId(false);

const TONES: AiComposeTone[] = [
  {_: 'aiComposeToneDefault', tone: 'formal', emoji_id: 1, title: 'Formal'},
  {_: 'aiComposeTone', pFlags: {}, id: 5, access_hash: 7, slug: 'pirate', title: 'Pirate'}
];

const PIRATE_INPUT = {_: 'inputAiComposeToneID' as const, id: 5, access_hash: 7};
const PIRATE_SLUG = {_: 'inputAiComposeToneSlug' as const, slug: 'pirate'};

const style = (fields: Partial<InputAiComposeStyle.inputAiComposeStyle>): InputAiComposeStyle.inputAiComposeStyle => ({
  _: 'inputAiComposeStyle',
  pFlags: {},
  ...fields
});
const draftWith = (aiStyle?: InputAiComposeStyle): DraftMessage => ({_: 'draftMessageEmpty', ai_style: aiStyle});

async function setup(
  state: Partial<State> = {},
  readDrafts?: (manager: AiTonesManager) => Promise<void>,
  tones: () => MaybePromise<AiComposeTone[]> = () => TONES
) {
  const manager = new AiTonesManager();
  let clock = 0;
  const {calls: requests, invokeApi} = createDeferredCalls();
  const pushToState = vi.fn();
  const listeners: {[name: string]: () => void} = {};
  const updates = catchUpdates();
  const getTone = vi.fn(async({processResult}: {processResult: (result: any) => any}) =>
    processResult({_: 'aicompose.tones', tones: [TONES[1]], users: []}));
  Object.assign(manager, {
    apiManager: {
      invokeApi: vi.fn((method: string, params: any) => method === 'aicompose.getTones' ?
        Promise.resolve(tones()).then((list) => ({_: 'aicompose.tones', tones: list, hash: 1, users: [] as any[]})) :
        invokeApi(method, params)),
      invokeApiSingleProcess: getTone
    },
    apiUpdatesManager: {addMultipleEventsListeners: updates.addMultipleEventsListeners},
    appDraftsManager: {
      tickDraftsClock: () => ++clock,
      addMissedDialogs: () => readDrafts?.(manager)
    },
    appMessagesManager: {getInputEntities: (): undefined => undefined},
    appPeersManager: {getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerUser', user_id: peerId, access_hash: 0})},
    appUsersManager: {saveApiUsers: () => {}},
    appStateManager: {getState: async() => ({aiChatStyles: {}, aiSendStyles: {}, ...state}), pushToState},
    rootScope: {
      myId: MY_ID,
      addEventListener: (name: string, callback: () => void) => listeners[name] = callback
    }
  });
  (manager as unknown as {after(): void}).after();
  await pause(0);

  const kept = () => dispatchedEvents(pushToState, 'aiChatStyles').pop();
  const toneListChanged = () => updates.dispatch({_: 'updateAiComposeTones'});
  return {manager, requests, invokeApi, getTone, kept, listeners, toneListChanged, pushToState, clock: () => clock};
}

describe('a chat\'s AI style, as the server keeps it', () => {
  test('is read from the chat\'s own draft, and a draft of the chat without one says it has none', async() => {
    const {manager, kept} = await setup();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'de'})), true);
    await pause(0);
    expect(kept()[CHAT_ID].style.to_lang).toBe('de');

    // * a topic's draft without it says nothing of the chat's
    manager.applyDraftChatStyle(CHAT_ID, draftWith(), false);
    expect(manager.getChatStyle(CHAT_ID).style.to_lang).toBe('de');

    manager.applyDraftChatStyle(CHAT_ID, undefined, true);
    await pause(0);
    expect(kept()).toEqual({});
  });

  test('names its tone as the editor does once the tone is found', async() => {
    const {manager} = await setup();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({tone: PIRATE_SLUG})), true);
    await pause(10);
    expect(manager.getChatStyle(CHAT_ID)).toMatchObject({toneKey: '5', toneTitle: 'Pirate'});
  });

  test('is the server\'s once its save went through, and a read asked for before that is older', async() => {
    const {manager, requests, invokeApi} = await setup();
    const saving = manager.setChatStyle(CHAT_ID, {toneNameOrId: '5', emojify: true});
    await pause(0);
    expect(invokeApi.mock.calls[0][0]).toBe('aicompose.setChatStyle');
    expect(requests[0].params).toMatchObject({style: {tone: PIRATE_INPUT, pFlags: {emojify: true}}});
    expect(manager.getChatStyle(CHAT_ID)).toBeUndefined();

    requests[0].deferred.resolve(true);
    expect(await saving).toEqual({ok: true});
    expect(manager.getChatStyle(CHAT_ID)).toMatchObject({toneTitle: 'Pirate'});

    manager.applyDraftChatStyle(CHAT_ID, undefined, true, 0);
    expect(manager.getChatStyle(CHAT_ID)).toBeDefined();
    manager.applyDraftChatStyle(CHAT_ID, undefined, true, 100);
    expect(manager.getChatStyle(CHAT_ID)).toBeUndefined();
  });

  test('takes a push over a read asked for before it', async() => {
    const {manager, clock} = await setup();
    const askedAt = clock();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'fr'})), true);
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'de'})), true, askedAt);
    expect(manager.getChatStyle(CHAT_ID).style.to_lang).toBe('fr');
  });

  test('sends its saves in order, a tone to look up included, and a refused one changes nothing', async() => {
    const {manager, requests} = await setup();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'de'})), true);

    const first = manager.setChatStyle(CHAT_ID, {toneNameOrId: 'formal'});
    const second = manager.setChatStyle(CHAT_ID, undefined);
    await pause(0);
    expect(requests).toHaveLength(1);
    requests[0].deferred.reject({type: 'FLOOD_WAIT_1', code: 420});
    expect(await first).toEqual({ok: false});
    expect(manager.getChatStyle(CHAT_ID).style.to_lang).toBe('de');

    await pause(0);
    expect(requests[1].params.style).toBeUndefined();
    requests[1].deferred.resolve(true);
    expect(await second).toEqual({ok: true});
    expect(manager.getChatStyle(CHAT_ID)).toBeUndefined();
  });

  test('is forgotten with the state after a gap too long to fill, to come again with the dialogs read anew', async() => {
    const {manager, kept} = await setup();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'de'})), true);
    manager.clear();
    await pause(0);
    expect(manager.getChatStyle(CHAT_ID)).toBeUndefined();
    expect(kept()).toEqual({});
  });

  test('is no part of what a draft holds', () => {
    const draft = draftMessage({message: 'hi'});
    expect(draftsAreEqual(draft, {...draft, ai_style: style({to_lang: 'de'})})).toBe(true);
    expect(draftsAreEqual(draft, {...draft, message: 'hey'})).toBe(false);
  });

  test('names its tone as the tone list does, a renamed one too', async() => {
    let pirate = 'Pirate';
    const {manager} = await setup({}, undefined, () => [{...TONES[1], title: pirate} as AiComposeTone]);
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({tone: PIRATE_INPUT})), true);
    await pause(10);
    expect(manager.getChatStyle(CHAT_ID).toneTitle).toBe('Pirate');

    pirate = 'Corsair';
    await manager.getTones(true);
    expect(manager.getChatStyle(CHAT_ID).toneTitle).toBe('Corsair');
  });

  test('names its tone anew when the list changes on another device, a change told of during a read too', async() => {
    let pirate = 'Pirate', renameDuringRead: (() => void) | undefined;
    const {manager, toneListChanged} = await setup({}, undefined, () => {
      const tones = [{...TONES[1], title: pirate} as AiComposeTone];
      // * told of once the read is on its way, before its answer is taken
      if(renameDuringRead) queueMicrotask(renameDuringRead);
      return tones;
    });
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({tone: PIRATE_INPUT})), true);
    await pause(10);
    pirate = 'Corsair';
    toneListChanged();
    await pause(10);
    expect(manager.getChatStyle(CHAT_ID).toneTitle).toBe('Corsair');

    renameDuringRead = () => {
      renameDuringRead = undefined;
      pirate = 'Buccaneer';
      toneListChanged();
    };
    pirate = 'Privateer';
    toneListChanged();
    await pause(10);
    expect(manager.getChatStyle(CHAT_ID).toneTitle).toBe('Buccaneer');
  });

  test('names a tone renamed while no chat had it as it is now, once a chat takes it', async() => {
    let pirate = 'Pirate';
    const {manager, toneListChanged} = await setup({}, undefined, () => [{...TONES[1], title: pirate} as AiComposeTone]);
    await manager.getTones();
    pirate = 'Corsair';
    toneListChanged();
    await pause(10);
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({tone: PIRATE_INPUT})), true);
    expect(manager.getChatStyle(CHAT_ID).toneTitle).toBe('Corsair');
  });

  test('takes no tone from a list a change has made stale while it is read anew', async() => {
    const read = deferredPromise<AiComposeTone[]>();
    let answer: () => MaybePromise<AiComposeTone[]> = () => TONES;
    const {manager, toneListChanged, getTone} = await setup({}, undefined, () => answer());
    await manager.getTones();
    // * the tone deleted on another device: its link asks the server while the list is on its way
    answer = () => read;
    toneListChanged();
    await pause(0);
    await manager.getToneBySlug('pirate');
    expect(getTone).toHaveBeenCalledWith(expect.objectContaining({method: 'aicompose.getTone'}));
    read.resolve([TONES[0]]);
  });

  test('is the same with its tone found and not found yet', () => {
    const tone = PIRATE_SLUG;
    expect(isSameAiSendStyle({tone, emojify: true}, {tone: {...tone}, toneNameOrId: '5', emojify: true})).toBe(true);
    expect(isSameAiSendStyle({tone}, {tone: {...tone, slug: 'viking'}})).toBe(false);
    expect(isSameAiSendStyle({tone, translateTo: 'de'}, {translateTo: 'de'})).toBe(false);
    expect(isSameAiSendStyle({tone: {_: 'inputAiComposeToneDefault', tone: 'formal'}, toneNameOrId: 'formal'}, {toneNameOrId: 'formal'})).toBe(true);
  });

  test('keeps what it had when the server says no', async() => {
    const {manager, requests} = await setup();
    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({to_lang: 'de'})), true);
    const reset = manager.setChatStyle(CHAT_ID, undefined);
    await pause(0);
    requests[0].deferred.resolve(false);
    expect(await reset).toEqual({ok: false});
    expect(manager.getChatStyle(CHAT_ID).style.to_lang).toBe('de');
  });

  test('finds another\'s tone out of the list, named and kept for a chat by its own input', async() => {
    const {manager, requests} = await setup({}, undefined, () => [TONES[0]]);
    expect(await manager.getToneOfInput(PIRATE_INPUT)).toMatchObject({title: 'Pirate'});
    expect(await manager.getToneOfInput({_: 'inputAiComposeToneDefault', tone: 'formal'})).toMatchObject({title: 'Formal'});

    manager.applyDraftChatStyle(CHAT_ID, draftWith(style({tone: PIRATE_INPUT})), true);
    await pause(10);
    expect(manager.getChatStyle(CHAT_ID)).toMatchObject({toneKey: '5', toneTitle: 'Pirate'});

    const kept = manager.setChatStyle(OTHER_ID, {toneNameOrId: '5', tone: PIRATE_INPUT});
    await pause(0);
    expect(requests[0].params.style.tone).toEqual(PIRATE_INPUT);
    requests[0].deferred.resolve(true);
    expect(await kept).toEqual({ok: true});
  });

  test('cannot keep a tone it does not know', async() => {
    const {manager, requests} = await setup();
    expect(await manager.setChatStyle(CHAT_ID, {toneNameOrId: 'gone'})).toEqual({ok: false, isToneMissing: true});
    expect(requests).toHaveLength(0);
  });
});

describe('a message rewritten in a chat\'s style', () => {
  // the server ignores a deleted tone: nothing is left to do when the request asks for nothing else
  test('finds its tone gone when the server sees no task in it, and only then', async() => {
    const {manager, invokeApi} = await setup();
    invokeApi.mockRejectedValue({type: 'AI_COMPOSE_TASK_MISSING'});
    const text = {_: 'textWithEntities' as const, text: 'hello', entities: [] as any[]};

    expect(await manager.composeMessageWithAi({text, tone: PIRATE_INPUT, toneNameOrId: '5'})).toMatchObject({ok: false, isToneMissing: true});
    expect((await manager.composeMessageWithAi({text, proofRead: true}) as any).isToneMissing, 'no tone asked for').toBeUndefined();
    expect((await manager.composeMessageWithAi({text, customPrompt: 'Like a pirate', toneNameOrId: '5'}) as any).isToneMissing, 'a prompt').toBeUndefined();
  });
});

describe('what the client kept by itself before the server kept it', () => {
  const kept = {
    [`${MY_ID}:${CHAT_ID}`]: JSON.stringify({toneNameOrId: 'formal', toneTitle: 'Formal', emojify: true}),
    [`${MY_ID}:${OTHER_ID}`]: JSON.stringify({proofRead: true}),
    [`${MY_ID}:-1001_7`]: JSON.stringify({translateTo: 'es'}),
    [`${MY_ID}:44`]: JSON.stringify({customPrompt: 'Be brief'}),
    ['2:42']: JSON.stringify({proofRead: true})
  };

  test('goes to the server once where the chat has none there, and nothing of it stays here', async() => {
    const {manager, requests, listeners, pushToState} = await setup({aiSendStyles: kept}, async(manager) => {
      manager.applyDraftChatStyle(OTHER_ID, draftWith(style({to_lang: 'it'})), true, 0);
    });
    listeners.managers_ready();
    await pause(10);

    expect(requests).toHaveLength(1);
    expect(requests[0].params).toMatchObject({
      peer: {user_id: CHAT_ID},
      style: {tone: {_: 'inputAiComposeToneDefault', tone: 'formal'}, pFlags: {emojify: true}}
    });
    requests[0].deferred.resolve(true);
    await pause(10);
    expect(pushToState).toHaveBeenLastCalledWith('aiSendStyles', {});
    expect(manager.getChatStyle(OTHER_ID).style.to_lang).toBe('it');
  });

  test('leaves a chat whose style was turned off on another device while it waited', async() => {
    const {manager, requests, listeners} = await setup({aiSendStyles: kept}, async(manager) => {
      manager.applyDraftChatStyle(CHAT_ID, draftWith(), true);
    });
    listeners.managers_ready();
    await pause(10);
    expect(requests.map(({params}) => params.peer.user_id)).toEqual([OTHER_ID]);
    expect(manager.getChatStyle(CHAT_ID)).toBeUndefined();
  });

  test('waits for the next start when the server\'s styles could not be read', async() => {
    const {requests, pushToState, listeners} = await setup({aiSendStyles: kept}, () => Promise.reject({type: 'NETWORK_BAD_REQUEST'}));
    listeners.managers_ready();
    await pause(10);
    expect(requests).toHaveLength(0);
    expect(pushToState).not.toHaveBeenCalledWith('aiSendStyles', expect.anything());
  });
});

describe('what the drafts bring of a chat\'s style', () => {
  async function setupDrafts() {
    const applyDraftChatStyle = vi.fn();
    const {updates} = await createDraftsManager({
      aiTonesManager: {applyDraftChatStyle},
      appPeersManager: {getPeerId, isChannel: () => false, isMonoforum: () => false}
    });
    return {updates, applyDraftChatStyle};
  }

  test('is the chat\'s from a push, and a topic\'s draft only says something of it when it carries one', async() => {
    const {updates, applyDraftChatStyle} = await setupDrafts();
    const draft = draftWith(style({to_lang: 'de'}));
    updates.receive({peer: {_: 'peerUser', user_id: CHAT_ID}, draft});
    updates.receive({peer: {_: 'peerUser', user_id: CHAT_ID}, top_msg_id: 5, draft});
    expect(applyDraftChatStyle.mock.calls).toEqual([[CHAT_ID, draft, true, undefined], [CHAT_ID, draft, false, undefined]]);
  });

  test('is nothing from a send\'s answer: it is the style as it was when the message went', async() => {
    const {updates, applyDraftChatStyle} = await setupDrafts();
    updates.receive({peer: {_: 'peerUser', user_id: CHAT_ID}, draft: draftWith(style({to_lang: 'de'})), local: true});
    expect(applyDraftChatStyle).not.toHaveBeenCalled();
  });

  test('is read into a copy of its tone: the state\'s mirror changes the stored one in place', () => {
    const tone = PIRATE_SLUG;
    expect(getAiSendStyleOfChatStyle({style: style({tone})}).tone).not.toBe(tone);
  });
});
