// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import type {Message} from '@layer';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import createAudioTranscription, {isTranscriptOnDevice} from '@components/audioTranscription';
import {
  getStoredLocalTranscription,
  resolveTranscriptionRoute,
  transcribeMessageOnDevice
} from '@lib/dictation/messageTranscription';
import {showTranscriptionPremiumToast} from '@components/transcriptionPremium';
import {getTranscriptionSettingsVersion, noteTranscriptionSettingsChange} from '@lib/dictation/transcriptionTypes';
import Modes from '@config/modes';
import {setMessageHeading} from '@components/chat/messageNavigation';
import {visibleVoiceTranscript} from '@components/chat/messageAccessibilityDetails';

vi.mock('@lib/dictation/messageTranscription', () => ({
  resolveTranscriptionRoute: vi.fn(async() => 'device'),
  transcribeMessageOnDevice: vi.fn(() => new Promise(() => {})),
  getStoredLocalTranscription: vi.fn(async(): Promise<undefined> => undefined)
}));
vi.mock('@components/transcriptionPremium', () => ({showTranscriptionPremiumToast: vi.fn()}));
// * the bubble making room for the text is the chat's: here it just changes, unless a test holds the changes as the
// * chat queues them (`bubbleChanges.queue`)
const bubbleChanges = vi.hoisted(() => ({queue: undefined as (() => void)[] | undefined}));
vi.mock('@components/chat/changeBubble', () => ({default: (_: HTMLElement, change: () => void) => {
  if(bubbleChanges.queue) bubbleChanges.queue.push(change);
  else change();
  return Promise.resolve();
}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));

const PEER_ID = 777 as PeerId;
// * a temporary id of its own for each test: the sends confirmed lately are remembered by it
let TEMP_MID = 101;
const SENT_MID = 2048;

const makeMessage = (mid: number, pending?: boolean) => ({
  _: 'message',
  peerId: PEER_ID,
  mid,
  id: mid,
  pFlags: pending ? {is_outgoing: true, out: true} : {out: true}
}) as unknown as Message.message;

const flush = async() => {
  for(let i = 0; i < 4; ++i) await pause(0);
};

let disposers: (() => void)[] = [];
afterEach(() => {
  bubbleChanges.queue = undefined;
  Modes.a11y = false;
  disposers.forEach((dispose) => dispose());
  disposers = [];
  document.body.replaceChildren();
});

beforeEach(() => {
  TEMP_MID += 1;
  vi.mocked(resolveTranscriptionRoute).mockReset().mockResolvedValue('device');
  vi.mocked(transcribeMessageOnDevice).mockReset().mockReturnValue(new Promise(() => {}));
  vi.mocked(getStoredLocalTranscription).mockReset().mockResolvedValue(undefined);
  vi.mocked(showTranscriptionPremiumToast).mockClear();
});

function mountRow(message: Message.message, options: {rowLater?: boolean, wrapperClass?: string} = {}) {
  const wrapper = document.createElement('div');
  wrapper.className = options.wrapperClass ?? 'document-wrapper';
  const row = Object.assign(document.createElement('div'), {message});
  wrapper.append(row);
  document.body.append(wrapper);
  const listenerSetter = new ListenerSetter();
  const middlewareHelper = getMiddleware();
  let builtRow = options.rowLater ? undefined : row;
  const transcription = createAudioTranscription({
    listenerSetter,
    middleware: middlewareHelper.get(),
    message,
    getRow: () => builtRow!
  });
  builtRow = row;
  const container = document.createElement('div');
  row.append(container);
  const dispose = render(() => transcription.button(), container);
  disposers.push(() => {
    dispose();
    listenerSetter.removeAll();
    middlewareHelper.destroy();
  });
  const button = container.querySelector<HTMLElement>('.audio-to-text-button')!;
  const text = () => wrapper.querySelector<HTMLElement>('.audio-transcribed-text');
  return {row, button, text, state: transcription.state, middlewareHelper};
}

const sent = (message: Message.message) => rootScope.dispatchEventSingle('message_sent', {
  storageKey: `${PEER_ID}_history`,
  tempId: TEMP_MID,
  tempMessage: makeMessage(TEMP_MID, true),
  mid: message.mid!,
  message
});

describe('pressed on a message of one\'s own still being sent', () => {
  test('it waits for it to be sent and transcribes the sent one', async() => {
    const {button, state} = mountRow(makeMessage(TEMP_MID, true));
    button.click();
    await flush();
    expect(state.status).toBe('loading');
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();

    sent(makeMessage(SENT_MID));
    await flush();
    expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
    expect(vi.mocked(transcribeMessageOnDevice).mock.calls[0][0].mid).toBe(SENT_MID);
  });

  test('the row still holding the one being sent, changed in place as it went: the sent one is transcribed', async() => {
    const pending = makeMessage(TEMP_MID, true);
    const {button} = mountRow(pending);
    sent(makeMessage(SENT_MID));
    delete pending.pFlags.is_outgoing;
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transcribeMessageOnDevice).mock.calls[0][0].mid).toBe(SENT_MID);
  });

  test('the row\'s message swapped for the sent one before the row hears of the send: the sent one is transcribed', async() => {
    let rowElement: HTMLElement & {message?: Message.message};
    const swap = ({tempId, message}: {tempId: number, message: Message.message}) => {
      if(rowElement?.message?.mid === tempId) rowElement.message = message;
    };
    rootScope.addEventListener('message_sent', swap as any);
    try {
      const {row, button, state} = mountRow(makeMessage(TEMP_MID, true));
      rowElement = row;
      button.click();
      await flush();
      expect(state.status).toBe('loading');

      sent(makeMessage(SENT_MID));
      await flush();
      expect(row.message.mid).toBe(SENT_MID);
      expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
      expect(vi.mocked(transcribeMessageOnDevice).mock.calls[0][0].mid).toBe(SENT_MID);
    } finally {
      rootScope.removeEventListener('message_sent', swap as any);
    }
  });

  test('its send confirmed before the row was built: a press transcribes the sent one', async() => {
    sent(makeMessage(SENT_MID));
    const {button, state} = mountRow(makeMessage(TEMP_MID, true), {rowLater: true});
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    expect(vi.mocked(transcribeMessageOnDevice).mock.calls[0][0].mid).toBe(SENT_MID);
    expect(state.status).toBe('loading');
  });

  test('one that did not go: the press is let go, nothing asked', async() => {
    const {button, state} = mountRow(makeMessage(TEMP_MID, true));
    button.click();
    await flush();
    rootScope.dispatchEventSingle('message_error', {storageKey: `${PEER_ID}_history`, peerId: PEER_ID, tempId: TEMP_MID, error: {type: 'X'} as unknown as ApiError});
    await flush();
    expect(state.status).toBe('idle');
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });
});

describe('pressed on a message of one\'s own whose send has failed already', () => {
  test('the failure came after the row: the press is let go at once, nothing asked', async() => {
    const {button, state} = mountRow(makeMessage(TEMP_MID, true));
    rootScope.dispatchEventSingle('message_error', {storageKey: `${PEER_ID}_history`, peerId: PEER_ID, tempId: TEMP_MID, error: {type: 'X'} as unknown as ApiError});
    button.click();
    await flush();
    expect(state.status).toBe('idle');
    expect(resolveTranscriptionRoute).not.toHaveBeenCalled();
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });

  test('the row was rendered failed: the same', async() => {
    const message = Object.assign(makeMessage(TEMP_MID, true), {error: {type: 'X'}});
    const {button, state} = mountRow(message);
    button.click();
    await flush();
    expect(state.status).toBe('idle');
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });
});

describe('the device could not', () => {
  const failed = (reason: 'failed' | 'no-speech' | 'language', settings?: number) => rootScope.dispatchEventSingle('message_transcribed', {
    peerId: PEER_ID,
    mid: SENT_MID,
    text: '',
    pending: false,
    failure: {reason, settings}
  });

  test('for a reason that may pass: a press asks again', async() => {
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('failed');
    expect(state.error).toBe(true);
    expect(text()!.classList.contains('hide')).toBe(false);
    button.click();
    expect(state.error).toBe(false);
    expect(state.pending).toBe(true);
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  });

  test('asked again, the chat making the changes later: the transcript stays mounted till its dots come, and after', async() => {
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('failed');
    expect(text()).not.toBeNull();
    bubbleChanges.queue = [];
    button.click();
    expect(text()).not.toBeNull();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
    expect(text()).not.toBeNull();
    const queued = bubbleChanges.queue!;
    bubbleChanges.queue = undefined;
    queued.forEach((change) => change());
    expect(state.status).toBe('transcribed');
    expect(state.pending).toBe(true);
    expect(text()).not.toBeNull();
    expect(text()!.classList.contains('hide')).toBe(false);
  });

  test('asked again where it now goes nowhere (Premium\'s now): the dots stop, nothing is busy', async() => {
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('failed');
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('premium');
    button.click();
    expect(state.pending).toBe(true);
    await vi.waitFor(() => expect(showTranscriptionPremiumToast).toHaveBeenCalled());
    await flush();
    expect(state.status).toBe('idle');
    expect(state.pending).toBe(false);
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
  });

  test('asked again where it goes nowhere, the chat making the changes later: the dots never come back after it', async() => {
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('failed');
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('premium');
    bubbleChanges.queue = [];
    button.click();
    await vi.waitFor(() => expect(showTranscriptionPremiumToast).toHaveBeenCalled());
    await flush();
    const queued = bubbleChanges.queue!;
    bubbleChanges.queue = undefined;
    queued.forEach((change) => change());
    expect(state.status).toBe('idle');
    expect(state.pending).toBe(false);
    expect(button.getAttribute('aria-busy')).not.toBe('true');
  });

  test('no model for its language: a press only hides what is said, until the models or the languages change', async() => {
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('language', getTranscriptionSettingsVersion());
    button.click();
    await flush();
    expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
    expect(text()!.classList.contains('hide')).toBe(true);
    button.click();
    await flush();
    expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);

    noteTranscriptionSettingsChange();
    button.click();
    expect(state.error).toBe(false);
    expect(state.pending).toBe(true);
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  });

  test('for a reason of the message (nothing heard in it): a press only hides what is said', async() => {
    const {button, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    failed('no-speech');
    button.click();
    await flush();
    expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1);
    expect(text()!.classList.contains('hide')).toBe(true);
  });
});

describe('a voice message in a link\'s preview', () => {
  test('its text is shown beside the row, as in a bubble', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'kept from before'});
    const {text, state} = mountRow(makeMessage(SENT_MID), {wrapperClass: 'webpage-preview webpage-preview-with-document'});
    await flush();
    expect(state.status).toBe('transcribed');
    expect(text()?.textContent).toBe('kept from before');
  });
});

test('pressed from the keyboard: the button stays enabled and focused while the way is decided', async() => {
  Modes.a11y = true;
  vi.mocked(resolveTranscriptionRoute).mockImplementation(() => new Promise(() => {}));
  const {button, state} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
  expect(button.tagName).toBe('BUTTON');
  button.focus();
  button.click();
  await flush();
  expect(state.status).toBe('loading');
  expect(button.hasAttribute('disabled')).toBe(false);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(document.activeElement).toBe(button);
  button.click();
  await flush();
  expect(resolveTranscriptionRoute).toHaveBeenCalledTimes(1);
});

describe('a transcription made on this device before', () => {
  test('shows as it was left, with no press', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'kept from before'});
    const {text, state} = mountRow(makeMessage(SENT_MID));
    await flush();
    expect(vi.mocked(getStoredLocalTranscription).mock.calls[0][0]).toMatchObject({peerId: PEER_ID, mid: SENT_MID});
    expect(state.status).toBe('transcribed');
    expect(text()!.textContent).toBe('kept from before');
    expect(text()!.classList.contains('hide')).toBe(false);
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });

  test('shows with no press when the row is built after it (a voice row after a reload)', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'kept from before'});
    const {text, state} = mountRow(makeMessage(SENT_MID), {rowLater: true});
    await flush();
    expect(state.status).toBe('transcribed');
    expect(text()!.textContent).toBe('kept from before');
  });

  test('made elsewhere after the row found none: a press shows it, nothing asked', async() => {
    const {button, text, state} = mountRow(makeMessage(SENT_MID));
    await flush();
    expect(state.status).toBe('idle');
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'made in another tab'});
    button.click();
    await flush();
    expect(getStoredLocalTranscription).toHaveBeenCalledTimes(2);
    expect(state.status).toBe('transcribed');
    expect(text()!.textContent).toBe('made in another tab');
    expect(resolveTranscriptionRoute).not.toHaveBeenCalled();
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });

  test('nothing heard in it: nothing shown until a press says so', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: '', noSpeech: true});
    const {text, state} = mountRow(makeMessage(SENT_MID));
    await flush();
    expect(state.status).toBe('idle');
    expect(text()).toBeNull();
  });
});

test('the route is the one once the list of models is known; Premium\'s offer where neither runs', async() => {
  let settle!: (route: 'premium') => void;
  vi.mocked(resolveTranscriptionRoute).mockImplementation(() => new Promise((resolve) => settle = resolve));
  const {button, state} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
  button.click();
  await flush();
  expect(state.status).toBe('loading');
  await vi.waitFor(() => expect(resolveTranscriptionRoute).toHaveBeenCalledTimes(1));
  expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  settle('premium');
  await flush();
  expect(state.status).toBe('idle');
  expect(showTranscriptionPremiumToast).toHaveBeenCalledTimes(1);
  expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
});

test('an answer come while the route was decided stays when the press goes nowhere', async() => {
  let settle!: (route: 'premium') => void;
  vi.mocked(resolveTranscriptionRoute).mockImplementation(() => new Promise((resolve) => settle = resolve));
  const {button, state, text} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
  button.click();
  await vi.waitFor(() => expect(resolveTranscriptionRoute).toHaveBeenCalledTimes(1));
  rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: 'heard elsewhere', pending: false});
  expect(state.text).toBe('heard elsewhere');
  settle('premium');
  await flush();
  expect(state.status).toBe('transcribed');
  expect(state.text).toBe('heard elsewhere');
  expect(text()).not.toBeNull();
});

test('the row went while the route was decided: no offer of Premium over what is shown now', async() => {
  let settle!: (route: 'premium') => void;
  vi.mocked(resolveTranscriptionRoute).mockImplementation(() => new Promise((resolve) => settle = resolve));
  const {button, state, middlewareHelper} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
  button.click();
  await vi.waitFor(() => expect(resolveTranscriptionRoute).toHaveBeenCalledTimes(1));
  middlewareHelper.clean();
  settle('premium');
  await flush();
  expect(state.status).toBe('idle');
  expect(showTranscriptionPremiumToast).not.toHaveBeenCalled();
});

describe('a scheduled message on the server\'s route', () => {
  const makeScheduled = () => ({...makeMessage(SENT_MID), pFlags: {out: true, is_scheduled: true}}) as unknown as Message.message;
  let transcribeAudio: ReturnType<typeof vi.fn>;
  let previousManagers: typeof rootScope.managers;
  beforeEach(() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    previousManagers = rootScope.managers;
    transcribeAudio = vi.fn();
    rootScope.managers = {appMessagesManager: {transcribeAudio}} as unknown as typeof rootScope.managers;
  });
  afterEach(() => {
    rootScope.managers = previousManagers;
  });

  const historyAnswer = () => rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: 'not this one', pending: false});

  test('settles from its own request\'s answer, never from the history\'s', async() => {
    let answer!: (result: {text: string}) => void;
    transcribeAudio.mockReturnValue(new Promise((resolve) => answer = resolve));
    const {button, state, text} = mountRow(makeScheduled());
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    historyAnswer();
    expect(state.status).toBe('loading');
    answer({text: 'scheduled words'});
    await flush();
    expect(state.status).toBe('transcribed');
    expect(state.pending).toBe(false);
    expect(text()!.textContent).toBe('scheduled words');
  });

  test('its final answer, come before the request\'s and kept for it, settles a row its pending answer showed with the dots', async() => {
    let answer!: (result: {text: string}) => void;
    transcribeAudio.mockReturnValue(new Promise((resolve) => answer = resolve));
    const {button, state, text} = mountRow(makeScheduled());
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: '', pending: true, scheduled: true});
    expect(state.status).toBe('transcribed');
    expect(state.pending).toBe(true);
    answer({text: 'scheduled words'});
    await flush();
    expect(state.pending).toBe(false);
    expect(text()!.textContent).toBe('scheduled words');
  });

  test('a retry of the device\'s failure, answered before its dots come: the answer shows, the dots stop', async() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('device');
    transcribeAudio.mockResolvedValue({text: 'scheduled words'});
    const {button, state, text} = mountRow(makeScheduled());
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: '', pending: false, scheduled: true, failure: {reason: 'failed'}});
    expect(state.error).toBe(true);
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    bubbleChanges.queue = [];
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    await flush();
    const queued = bubbleChanges.queue!;
    bubbleChanges.queue = undefined;
    queued.forEach((change) => change());
    expect(state.pending).toBe(false);
    expect(state.error).toBe(false);
    expect(text()!.textContent).toBe('scheduled words');
  });

  test('the voice missing (an empty answer) ends the loading as the error', async() => {
    transcribeAudio.mockResolvedValue({text: ''});
    const {button, state} = mountRow(makeScheduled());
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await flush();
    expect(state.status).toBe('transcribed');
    expect(state.error).toBe(true);
  });

  test('a request that fails otherwise lets the press go', async() => {
    transcribeAudio.mockRejectedValue({type: 'FLOOD_WAIT_5'});
    const {button, state} = mountRow(makeScheduled());
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await flush();
    expect(state.status).toBe('idle');
  });
});

test('an on-device transcription called off after its words began: they go with the dots, and a press again shows one transcript', async() => {
  const {button, state, text} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
  const progress = (update: {text: string, pending?: boolean, cancelled?: boolean}) => rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, ...update});
  button.click();
  await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
  progress({text: 'the first words', pending: true});
  expect(text()!.textContent).toContain('the first words');
  expect(text()!.querySelector('.audio-transcribing-dots')).not.toBeNull();

  progress({text: '', cancelled: true});
  expect(state.status).toBe('idle');
  expect(text()).toBeNull();
  expect(document.querySelector('.audio-transcribing-dots')).toBeNull();

  button.click();
  await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(2));
  progress({text: 'again', pending: true});
  expect(document.querySelectorAll('.audio-transcribed-text')).toHaveLength(1);
  expect(text()!.textContent).toContain('again');
});

describe('where the shown transcript was made', () => {
  const transcribed = (update: object) => rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: 'words', pending: false, ...update});

  test('on the device, or the server\'s: the bubble says which (the server\'s rating only for its own)', async() => {
    const {button, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    transcribed({source: {documentId: undefined, ephemeralId: undefined}});
    expect(isTranscriptOnDevice(document.body)).toBe(true);
    expect(text()!.hasAttribute('data-transcribed-on-device')).toBe(true);
  });

  test('the server\'s: no mark of the device', async() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    const previousManagers = rootScope.managers;
    rootScope.managers = {appMessagesManager: {transcribeAudio: vi.fn(() => new Promise(() => {}))}} as unknown as typeof rootScope.managers;
    try {
      const {button, text} = mountRow(makeMessage(SENT_MID));
      await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
      button.click();
      await flush();
      transcribed({});
      expect(text()!.textContent).toBe('words');
      expect(isTranscriptOnDevice(document.body)).toBe(false);
    } finally {
      rootScope.managers = previousManagers;
    }
  });

  test('made on the device: the server\'s transcription come later, even an empty one, leaves it as it is', async() => {
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    transcribed({text: 'on the device', source: {documentId: undefined, ephemeralId: undefined}});
    transcribed({text: 'the server\'s'});
    transcribed({text: ''});
    expect(state.error).toBe(false);
    expect(text()!.textContent).toBe('on the device');
    expect(isTranscriptOnDevice(document.body)).toBe(true);
  });

  test('kept from this device and shown with no press: the server\'s come later leaves it as it is', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'kept from before'});
    const {text} = mountRow(makeMessage(SENT_MID));
    await flush();
    transcribed({text: ''});
    expect(text()!.textContent).toBe('kept from before');
  });

  test('the server\'s: one called off on the device leaves it as it is', async() => {
    const {text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    transcribed({text: 'the server\'s'});
    transcribed({text: '', cancelled: true, source: {documentId: undefined, ephemeralId: undefined}});
    expect(text()!.textContent).toBe('the server\'s');
  });

  test('kept from this device: on the device', async() => {
    vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'kept from before'});
    mountRow(makeMessage(SENT_MID));
    await flush();
    expect(isTranscriptOnDevice(document.body)).toBe(true);
  });
});

describe('pressed while the one kept on this device is still being read', () => {
  test('the kept text shows: no way is chosen, nothing asked of the device or the server', async() => {
    let read!: (stored: {text: string}) => void;
    vi.mocked(getStoredLocalTranscription).mockReturnValue(new Promise((resolve) => read = resolve));
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await flush();
    expect(state.status).toBe('loading');
    read({text: 'kept from before'});
    await flush();
    expect(state.status).toBe('transcribed');
    expect(text()!.textContent).toBe('kept from before');
    expect(isTranscriptOnDevice(document.body)).toBe(true);
    expect(getStoredLocalTranscription).toHaveBeenCalledTimes(1);
    expect(resolveTranscriptionRoute).not.toHaveBeenCalled();
    expect(transcribeMessageOnDevice).not.toHaveBeenCalled();
  });
});

describe('a retry on the server\'s route whose request fails with no answer', () => {
  let transcribeAudio: ReturnType<typeof vi.fn>;
  let previousManagers: typeof rootScope.managers;
  beforeEach(() => {
    previousManagers = rootScope.managers;
    transcribeAudio = vi.fn(() => Promise.reject(new Error('network')));
    rootScope.managers = {appMessagesManager: {transcribeAudio}} as unknown as typeof rootScope.managers;
  });
  afterEach(() => {
    rootScope.managers = previousManagers;
  });

  test('the dots stop and the next press asks again', async() => {
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: '', pending: false, failure: {reason: 'failed'}});
    expect(state.error).toBe(true);

    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    await flush();
    expect(state.pending).toBe(false);
    expect(state.status).toBe('idle');

    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(2));
  });

  test('the chat making the changes later: the dots stop after they come', async() => {
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeMessageOnDevice).toHaveBeenCalledTimes(1));
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: '', pending: false, failure: {reason: 'failed'}});
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    bubbleChanges.queue = [];
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    await flush();
    const queued = bubbleChanges.queue!;
    bubbleChanges.queue = undefined;
    queued.forEach((change) => change());
    expect(state.pending).toBe(false);
    expect(state.status).toBe('idle');
  });

  test('a first press whose request fails is let go too', async() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    await flush();
    expect(state.status).toBe('idle');
  });

  test('the manager\'s empty final answer (the error) still queued in the chat when the request fails: the error stands', async() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    let fail!: (error: Error) => void;
    transcribeAudio.mockReturnValue(new Promise((_, reject) => fail = reject));
    const {button, state} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    bubbleChanges.queue = [];
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: '', pending: false});
    fail(new Error('TRANSCRIPTION_FAILED'));
    await flush();
    const queued = bubbleChanges.queue!;
    bubbleChanges.queue = undefined;
    queued.forEach((change) => change());
    expect(state.status).toBe('transcribed');
    expect(state.error).toBe(true);
  });

  test('an answer come before the failure stays', async() => {
    vi.mocked(resolveTranscriptionRoute).mockResolvedValue('cloud');
    let fail!: (error: Error) => void;
    transcribeAudio.mockReturnValue(new Promise((_, reject) => fail = reject));
    const {button, state, text} = mountRow(makeMessage(SENT_MID));
    await vi.waitFor(() => expect(getStoredLocalTranscription).toHaveBeenCalled());
    button.click();
    await vi.waitFor(() => expect(transcribeAudio).toHaveBeenCalledTimes(1));
    rootScope.dispatchEventSingle('message_transcribed', {peerId: PEER_ID, mid: SENT_MID, text: 'words', pending: false});
    fail(new Error('late'));
    await flush();
    expect(state.status).toBe('transcribed');
    expect(text()!.textContent).toBe('words');
  });
});


test('the native message bubble retains disclosed transcription and hides it on collapse', async() => {
  Modes.a11y = true;
  vi.mocked(getStoredLocalTranscription).mockResolvedValue({text: 'Recognized text'});
  const {row, button, text} = mountRow(makeMessage(SENT_MID));
  await vi.waitFor(() => expect(text()?.textContent).toBe('Recognized text'));
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.setAttribute('role', 'article');
  bubble.dataset.mid = String(SENT_MID);
  bubble.append(row.parentElement!);
  document.body.append(bubble);
  setMessageHeading(bubble, 'Alice', 'Voice message');
  expect(text()!.closest('[aria-hidden="true"]')).toBeNull();
  expect(visibleVoiceTranscript(bubble)).toBe('Recognized text');
  button.click();
  await flush();
  expect(text()!.classList.contains('hide')).toBe(true);
  expect(text()!.getAttribute('aria-hidden')).toBe('true');
  expect(visibleVoiceTranscript(bubble)).toBe('');
  button.click();
  await flush();
  expect(text()!.closest('[aria-hidden="true"]')).toBeNull();
  expect(visibleVoiceTranscript(bubble)).toBe('Recognized text');
});
