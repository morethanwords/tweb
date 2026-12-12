import {children, createEffect, createMemo, createUniqueId, JSX, onCleanup, Show} from 'solid-js';
import {createStore} from 'solid-js/store';
import {Message} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import ListenerSetter from '@helpers/listenerSetter';
import findUpClassName from '@helpers/dom/findUpClassName';
import noop from '@helpers/noop';
import {IconTsx} from '@components/iconTsx';
import {hideToast, toastNew} from '@components/toast';
import anchorCallback from '@helpers/dom/anchorCallback';
import A11yButton from '@components/a11yButton';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import changeBubble from '@components/chat/changeBubble';

export type TranscriptionStatus = 'idle' | 'loading' | 'transcribed';

export type TranscriptionState = {
  status: TranscriptionStatus,
  text: string,
  pending: boolean,
  error: boolean,
  expanded: boolean
};

type TranscribableRow = HTMLElement & {message: Message.message};

export function reduceTranscribed(
  prev: TranscriptionState,
  update: {text: string, pending?: boolean}
): Partial<TranscriptionState> {
  return {
    status: 'transcribed',
    text: update.text,
    pending: !!update.pending,
    // The server signals failure with empty text and no pending flag.
    error: !update.text && !update.pending,
    expanded: prev.status === 'transcribed' ? prev.expanded : true
  };
}

function TranscribedText(props: {id: string, state: TranscriptionState}) {
  return (
    <div
      class="audio-transcribed-text"
      id={props.id}
      aria-busy={props.state.pending}
      classList={{
        'is-error': props.state.error,
        'hide': !props.state.expanded
      }}
    >
      <Show when={props.state.error} fallback={props.state.text}>
        {i18n('Chat.Voice.Transribe.Error')}
      </Show>
      <Show when={props.state.pending}>
        {/* three real dots rather than an animated `content`, which only pseudo-elements can do —
          each fades in on its own beat, and they hold the width even while hidden */}
        <span class="audio-transcribing-dots" aria-hidden="true">
          {[1, 2, 3].map((i) => (
            <span class={`audio-transcribing-dots-dot audio-transcribing-dots-dot-${i}`}>.</span>
          ))}
        </span>
      </Show>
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
    if(!element || element === mounted) {
      return;
    }

    mounted = element;
    const row = props.row();
    if(findUpClassName(row, 'document-wrapper')) row.after(element);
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
      disabled={props.state.status === 'loading'}
      onClick={props.onClick}
    >
      <IconTsx icon={hasText() && props.state.expanded ? 'up' : 'transcribe'} />
      <TranscribeLoader active={props.state.status === 'loading' || props.state.pending} />
    </A11yButton>
  );
}

export default function createAudioTranscription(options: {
  listenerSetter: ListenerSetter,
  getRow: () => TranscribableRow
}) {
  const [state, setState] = createStore<TranscriptionState>({
    status: 'idle',
    text: '',
    pending: false,
    error: false,
    expanded: false
  });

  options.listenerSetter.add(rootScope)('message_transcribed', ({peerId, mid, text, pending, scheduled}) => {
    const {message} = options.getRow();
    if(peerId !== message.peerId || mid !== message.mid || !!scheduled !== !!message.pFlags.is_scheduled) {
      return;
    }

    changeBubble(options.getRow(), () => setState((prev) => reduceTranscribed(prev, {text, pending})));
  });

  const onClick = () => {
    if(state.status === 'transcribed') {
      changeBubble(options.getRow(), () => setState('expanded', (expanded) => !expanded));
      return;
    }

    if(state.status === 'loading') {
      return;
    }

    const {message} = options.getRow();
    if(message.pFlags.is_outgoing) {
      return;
    }

    if(!rootScope.getPremium()) {
      toastNew({
        langPackKey: 'AudioAndVideoTranscription.PremiumAlert',
        langPackArguments: [anchorCallback(() => {
          hideToast();
          hotReloadGuard.showPremiumPopup({feature: 'voice_to_text'});
        })]
      });
      return;
    }

    setState('status', 'loading');
    if(!message.pFlags.is_scheduled) {
      rootScope.managers.appMessagesManager.transcribeAudio(message).catch(noop);
      return;
    }

    // a scheduled message's id may equal a history message's: only the final answer of its own request (its transcription id) settles it
    rootScope.managers.appMessagesManager.transcribeAudio(message, true).then((result) => {
      changeBubble(options.getRow(), () => {
        if(state.status === 'loading' || state.pending) setState((prev) => reduceTranscribed(prev, {text: result.text}));
      });
    }, noop);
  };

  return {
    state,
    button: (): JSX.Element => (
      <TranscribeButton state={state} row={options.getRow} onClick={onClick} />
    )
  };
}
