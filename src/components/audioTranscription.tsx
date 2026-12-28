import Modes from '@config/modes';
import {children, createEffect, createMemo, createUniqueId, JSX, onCleanup, Show} from 'solid-js';
import {createStore} from 'solid-js/store';
import {render} from 'solid-js/web';
import {Message} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import ListenerSetter from '@helpers/listenerSetter';
import trackSentMessage from '@components/trackSentMessage';
import findUpClassName from '@helpers/dom/findUpClassName';
import noop from '@helpers/noop';
import {IconTsx} from '@components/iconTsx';
import A11yButton from '@components/a11yButton';
import changeBubble from '@components/chat/changeBubble';
import {Middleware} from '@helpers/middleware';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {
  canRetryTranscription,
  getTranscriptionContent,
  isTranscriptionUpdateFor,
  type LocalTranscriptionProgress,
  type ModelDownloadProgress,
  type TranscriptionFailure
} from '@lib/dictation/transcriptionTypes';
import type {TranscriptionRoute} from '@lib/dictation/messageTranscription';
import type {AppManagers} from '@lib/managers';
import {getModelDownloadText} from '@components/chat/dictation/modelDownloadText';
import {resolveMessageTranscriptionRoute} from '@components/transcriptionRoute';

export type TranscriptionStatus = 'idle' | 'loading' | 'transcribed';

export type TranscriptionState = {
  status: TranscriptionStatus,
  text: string,
  pending: boolean,
  error: boolean,
  failure?: TranscriptionFailure,
  download?: ModelDownloadProgress,
  expanded: boolean,
  onDevice?: boolean
};

type TranscribableRow = HTMLElement & {message: Message.message};

export function reduceTranscribed(
  prev: TranscriptionState,
  update: {text: string, pending?: boolean} & LocalTranscriptionProgress
): Partial<TranscriptionState> {
  if(update.cancelled) {
    return {status: 'idle', text: '', pending: false, error: false, failure: undefined, download: undefined, expanded: false, onDevice: false};
  }

  return {
    status: 'transcribed',
    ...getTranscriptionContent(update),
    onDevice: !!update.source,
    expanded: prev.status === 'transcribed' ? prev.expanded : true
  };
}

export function getTranscriptionErrorText(failure?: TranscriptionFailure) {
  switch(failure?.reason) {
    case 'too-long':
      return i18n('Transcription.ErrorTooLong');
    case 'language':
      return failure.languageName ?
        i18n('Transcription.ErrorLanguage', [failure.languageName]) :
        i18n('Transcription.ErrorLanguageUnknown');
    case 'failed':
      return i18n('Transcription.ErrorOnDevice');
    default:
      return i18n('Chat.Voice.Transribe.Error');
  }
}

const ON_DEVICE_ATTRIBUTE = 'data-transcribed-on-device';

export function markTranscriptOnDevice(element: HTMLElement, onDevice: boolean) {
  element.toggleAttribute(ON_DEVICE_ATTRIBUTE, onDevice);
}

export function isTranscriptOnDevice(bubble: HTMLElement) {
  return !!bubble?.querySelector(`[${ON_DEVICE_ATTRIBUTE}]`);
}

function createTranscribingDots() {
  return (
    <span class="audio-transcribing-dots" aria-hidden="true">
      {[1, 2, 3].map((i) => (
        <span class={`audio-transcribing-dots-dot audio-transcribing-dots-dot-${i}`}>.</span>
      ))}
    </span>
  ) as HTMLElement;
}

export type TranscriptionContentState = Pick<TranscriptionState, 'text' | 'pending' | 'error' | 'failure' | 'download'>;

function TranscriptionContent(props: {state: TranscriptionContentState}) {
  return (
    <>
      <Show
        when={props.state.error}
        fallback={!props.state.text && props.state.pending && props.state.download ?
          <span class="audio-transcribing-download">{getModelDownloadText(props.state.download.loaded, props.state.download.total)}</span> :
          props.state.text}
      >
        {getTranscriptionErrorText(props.state.failure)}
      </Show>
      <Show when={props.state.pending}>
        {createTranscribingDots()}
      </Show>
    </>
  );
}

export function mountTranscriptionContent(parent: HTMLElement) {
  const holder = document.createElement('span');
  parent.prepend(holder);
  const [state, setState] = createStore<TranscriptionContentState>({text: '', pending: true, error: false});
  const dispose = render(() => <TranscriptionContent state={state} />, holder);
  return {
    set: (update: Partial<TranscriptionContentState>) => setState(update),
    dispose: () => {
      dispose();
      holder.remove();
    }
  };
}

function TranscribedText(props: {id: string, state: TranscriptionState}) {
  return (
    <div
      class="audio-transcribed-text"
      aria-hidden={Modes.a11y && !props.state.expanded ? true : undefined}
      id={props.id}
      dir="auto"
      aria-busy={props.state.pending}
      data-transcribed-on-device={props.state.onDevice ? '' : undefined}
      classList={{
        'is-error': props.state.error,
        'hide': !props.state.expanded
      }}
    >
      <TranscriptionContent state={props.state} />
    </div>
  );
}

function TranscribeLoader(props: {active: boolean}) {
  return (
    <div class="loader" aria-hidden="true" classList={{active: props.active}}>
      <svg class="audio-transcribe-outline" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 24">
        <rect
          class="audio-transcribe-outline-rect"
          fill="transparent"
          stroke-width="3"
          stroke-linejoin="round"
          rx="6"
          ry="6"
          stroke="var(--message-primary-color)"
          stroke-dashoffset="1"
          stroke-dasharray="32,68"
          width="32"
          height="24"
        />
      </svg>
    </div>
  );
}

function TranscribeButton(props: {
  state: TranscriptionState,
  row: () => TranscribableRow,
  onClick: () => void
}) {
  // The text cannot live inside the row (a fixed-height flex line): it is mounted beside it.
  const hasText = createMemo(() => props.state.status === 'transcribed');
  const textId = createUniqueId();
  // Readable content, not a live status: streamed updates must not re-announce the transcript.
  // Resolve Solid's lazy component with `children` so the effect can move its actual DOM node.
  const text = children(() => hasText() ? <TranscribedText id={textId} state={props.state} /> : undefined);

  let mounted: HTMLElement;
  createEffect(() => {
    const element = text() as HTMLElement;
    if(element === mounted) {
      return;
    }

    mounted?.remove();
    mounted = element;
    if(!element) {
      return;
    }

    const row = props.row();
    if(findUpClassName(row, 'document-wrapper') || findUpClassName(row, 'webpage-preview')) row.after(element);
    else findUpClassName(row, 'quote-text')?.append(element);
  });

  onCleanup(() => mounted?.remove());

  return (
    <A11yButton
      class="audio-to-text-button"
      aria-label={I18n.format(hasText() ? 'AccDescr.ToggleTranscription' : 'AccDescr.TranscribeAudio', true)}
      aria-expanded={hasText() ? props.state.expanded : undefined}
      aria-controls={hasText() ? textId : undefined}
      aria-busy={props.state.status === 'loading' || props.state.pending}
      onClick={props.onClick}
    >
      <IconTsx icon={hasText() && props.state.expanded ? 'up' : 'transcribe'} />
      <TranscribeLoader active={props.state.status === 'loading' || props.state.pending} />
    </A11yButton>
  );
}

export default function createAudioTranscription(options: {
  listenerSetter: ListenerSetter,
  middleware: Middleware,
  message: Message.message,
  getRow: () => TranscribableRow
}) {
  const [state, setState] = createStore<TranscriptionState>({
    status: 'idle',
    text: '',
    pending: false,
    error: false,
    expanded: false
  });

  const getRowMessage = () => options.getRow()?.message ?? options.message;
  const {getMessage, whenSent} = trackSentMessage(options.listenerSetter, getRowMessage);

  const change = (callback: () => void) => changeBubble(options.getRow(), callback);

  let answersShown = 0;
  let askedRoute: TranscriptionRoute;
  const isOfAnotherWay = (route: TranscriptionRoute) => state.status === 'transcribed' && !state.error &&
    route !== (state.onDevice ? 'device' : 'cloud') && route !== askedRoute;
  options.listenerSetter.add(rootScope)('message_transcribed', (update) => {
    if(!isTranscriptionUpdateFor(update, getMessage())) {
      return;
    }

    change(() => {
      if(isOfAnotherWay(update.source ? 'device' : 'cloud')) return;
      ++answersShown;
      setState((prev) => reduceTranscribed(prev, update));
    });
  });

  // Drop a stored transcript lookup that misses because another tab can write the transcript without notifying this row.
  let storedLookup: {message: Message.message, text: Promise<string | undefined>} | undefined;
  const getStoredText = (message: Message.message, managers: AppManagers) => {
    if(storedLookup?.message === message) return storedLookup.text;
    const lookup: NonNullable<typeof storedLookup> = {
      message,
      text: import('@lib/dictation/messageTranscription')
      .then(({getStoredLocalTranscription}) => getStoredLocalTranscription(message, managers))
      .then((stored) => stored?.text, (err): string | undefined => {
        console.error('a kept transcription could not be read', err);
        return undefined;
      })
      .then((text) => {
        if(!text && storedLookup === lookup) storedLookup = undefined;
        return text;
      })
    };
    storedLookup = lookup;
    return lookup.text;
  };
  const showStoredText = (text: string, status: TranscriptionStatus) => {
    change(() => {
      if(state.status !== status) return;
      ++answersShown;
      setState((prev) => ({...reduceTranscribed(prev, {text}), onDevice: true}));
    });
  };

  const isWaiting = () => state.status === 'loading' || (state.status === 'transcribed' && state.pending);
  const settleUnanswered = () => {
    if(!options.middleware()) return;
    // Check whether the row is still waiting in the bubble's queued callback, after any final update already queued there.
    change(() => {
      if(!options.middleware() || !isWaiting()) return;
      setState(state.status === 'transcribed' && state.text ? {pending: false} : {status: 'idle', pending: false});
    });
  };

  let isAsking = false;
  const onClick = async() => {
    // Keep the button enabled while checking the request so keyboard focus stays on it.
    if(isAsking) return;
    if(state.status === 'transcribed') {
      if(!(state.error && canRetryTranscription(state.failure))) {
        change(() => setState('expanded', (expanded) => !expanded));
        return;
      }

      change(() => setState({error: false, failure: undefined, text: '', pending: true, expanded: true}));
    }

    if(state.status === 'loading') {
      return;
    }

    const managers = bindManagersToSession(rootScope.managers);
    const isPremium = rootScope.getPremium();
    const answersBefore = answersShown;
    if(state.status !== 'transcribed') setState('status', 'loading');
    isAsking = true;
    let message: Message.message | undefined, route: TranscriptionRoute | undefined, storedText: string | undefined;
    let transcription: typeof import('@lib/dictation/messageTranscription') | undefined;
    try {
      [message, transcription] = await Promise.all([whenSent(getMessage()), import('@lib/dictation/messageTranscription')]);
      if(message) storedText = await getStoredText(message, managers);
      if(message && !storedText) route = await resolveMessageTranscriptionRoute(isPremium, options.middleware);
    } catch{} finally {
      isAsking = false;
    }

    if(options.middleware() && storedText) {
      showStoredText(storedText, state.status === 'transcribed' ? 'transcribed' : 'loading');
      return;
    }

    if(!options.middleware() || !message || !route || !transcription) {
      change(() => answersShown === answersBefore && setState({status: 'idle', pending: false}));
      return;
    }

    askedRoute = route;
    if(route === 'device') {
      transcription.transcribeMessageOnDevice(message, {managers, middleware: options.middleware}).catch(noop);
      return;
    }

    if(!message.pFlags.is_scheduled) {
      managers.appMessagesManager.transcribeAudio(message).catch(settleUnanswered);
      return;
    }

    // a scheduled message's id may equal a history message's: only the final answer of its own request (its transcription id) settles it
    managers.appMessagesManager.transcribeAudio(message, true).then(
      (result) => ({text: result.text}),
      (): {text: string} | undefined => undefined
    ).then((update) => {
      if(!update) return settleUnanswered();
      if(!options.middleware()) return;
      change(() => isWaiting() && setState((prev) => reduceTranscribed(prev, update)));
    });
  };

  const showStored = async() => {
    const message = getMessage();
    if(message.pFlags.is_outgoing) return;
    const text = await getStoredText(message, bindManagersToSession(rootScope.managers));
    if(!text || state.status !== 'idle' || !options.middleware() || getMessage() !== message) return;
    showStoredText(text, 'idle');
  };

  void showStored();

  return {
    state,
    button: (): JSX.Element => (
      <TranscribeButton state={state} row={options.getRow} onClick={onClick} />
    )
  };
}
