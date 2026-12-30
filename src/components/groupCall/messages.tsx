import {batch, createEffect, createMemo, createSignal, onCleanup, onMount, Show} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import type {Reaction, TextWithEntities} from '@layer';
import type {MarkupTooltipTypes} from '@components/chat/markupTooltip';
import type {GroupCallChatMessage} from '@appManagers/appGroupCallMessagesManager';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import type InputFieldAnimated from '@components/inputFieldAnimated';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {i18n} from '@lib/langPack';
import noop from '@helpers/noop';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import Modes from '@config/modes';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {AvatarNewTsx} from '@components/avatarNew';
import ReactionElement, {REACTION_EFFECT_SIZES} from '@components/chat/reaction';
import {messageToReaction, reactionToMessage} from '@components/chat/reactionMessage';
import {ChatReactionsMenu} from '@components/chat/reactionsMenu';
import InputFieldMessage from '@components/inputFieldMessage';
import PeerTitle from '@components/peerTitle';
import {observeResize} from '@components/resizeObserver';
import {toastNew} from '@components/toast';
import {CROSS_FADE_KEYFRAMES, getAnimatedOptions} from '@helpers/dom/crossfadeContent';
import customProperties from '@helpers/dom/customProperties';
import liteMode from '@helpers/liteMode';
import themeController from '@helpers/themeController';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import isSendShortcutPressed, {isSendShortcutLeft} from '@helpers/dom/isSendShortcutPressed';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import sequentialDom from '@helpers/sequentialDom';
import {AnimatedShow, GrowHeightList} from '@helpers/solid/animations';
import createMiddleware from '@helpers/solid/createMiddleware';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import classNames from '@helpers/string/classNames';
import {getTransition} from '@config/transitions';
import {useAppConfig} from '@stores/appState';
import {DEFAULT_LENGTH_LIMIT, isGroupCallMessageEntity} from '@lib/calls/e2e/groupCallMessage';

// what isGroupCallMessageEntity leaves of a message
const MESSAGE_FORMATTING: MarkupTooltipTypes[] = ['bold', 'italic', 'underline', 'strikethrough', 'spoiler'];

// in step with the buttons it lifts (`--transition-standard-in`)
const FIELD_KEYFRAMES: Keyframe[] = [{opacity: 0, translate: '0 100%'}, {opacity: 1, translate: '0 0'}];

type MessagesProps = {
  instance: GroupCallInstance,
  /** The panel, for the effects of the reactions: over the app they would not be seen in full screen, nor on a phone */
  effectsContainer: () => HTMLElement
};

function MessageRow(props: MessagesProps & {row: GroupCallChatMessage, isNew: boolean}) {
  let body!: HTMLElement;
  const text = createMemo(() => {
    const {text, entities} = wrapTextWithEntities(props.row.text);
    return wrapRichText(text.replace(/\n/g, ' '), {
      entities,
      noLinks: true,
      textColor: 'white',
      middleware: createMiddleware().get()
    });
  });

  onMount(async() => {
    if(!props.isNew) return;
    const middleware = createMiddleware().get();
    const reaction = await messageToReaction(props.row.text);
    // with no frames in the background the effects would wait there, one for every message
    if(!reaction || body.ownerDocument.hidden) return;
    let isInView = false;
    // the effect is not cut with the list: that of a message out of it would play over the videos or the buttons. A new
    // one is at the bottom edge, with no height yet
    sequentialDom.measure(() => {
      if(!middleware()) return;
      const row = body.closest('.group-call-message-wrapper')!.getBoundingClientRect();
      const list = body.closest('.group-call-messages')!.getBoundingClientRect();
      isInView = row.bottom > list.top && row.top < list.bottom + 1;
    });
    sequentialDom.mutate(() => {
      if(!isInView) return;
      body.classList.add('is-reaction', reaction._ === 'reactionCustomEmoji' ? 'is-custom' : 'is-regular');
      ReactionElement.fireAroundAnimation({
        reaction,
        sizes: REACTION_EFFECT_SIZES,
        stickerContainer: body,
        container: props.effectsContainer(),
        managers: props.instance.managers,
        middleware,
        cache: {},
        textColor: 'white',
        // the messages move all along: this one opens, the field it was sent from leaves, others come
        followUntil: new Promise(noop)
      });
    });
  });

  return (
    <div class="group-call-message-wrapper">
      <div class={classNames(
        'group-call-message',
        props.row.pending && 'is-pending',
        props.row.failed && 'is-failed'
      )}>
        <AvatarNewTsx
          peerId={props.row.fromId}
          accountNumber={props.instance.accountNumber}
          size={20}
          class="group-call-message-avatar"
        />
        <div class="group-call-message-text spoilers-container">
          <span class="group-call-message-name">
            {new PeerTitle({
              peerId: props.row.fromId,
              accountNumber: props.instance.accountNumber,
              dialog: false,
              onlyFirstName: true
            }).element}
          </span>
          {' '}
          <bdi ref={body}><span>{text()}</span></bdi>
          <Show when={props.row.failed}>
            {' '}
            <span class="group-call-message-error">{i18n('VoiceChat.Message.NotSent')}</span>
          </Show>
        </div>
      </div>
    </div>
  );
}

/** The last messages of the call, over the panel */
export function GroupCallMessages(props: MessagesProps) {
  const [rows, setRows] = createStore<GroupCallChatMessage[]>([]);
  // those there are as the panel opens have had their effects
  let isLoaded = false;

  const load = async() => {
    const {instance} = props;
    const messages = await instance.managers.appGroupCallMessagesManager.getMessages(instance.id);
    // the server cannot slip a plain message in among a conference's encrypted ones
    const shown = instance.isConference ? messages.filter((message) => message.encrypted) : messages;
    setRows(reconcile(shown, {key: 'key'}));
    isLoaded = true;
  };

  void load();
  subscribeOn(rootScope)('group_call_messages', ({callId}) => {
    if(callId === props.instance.id) void load();
  });

  return (
    <div class="group-call-messages no-scrollbar">
      <div role="log" aria-label={i18n('VoiceChat.Messages').textContent}>
        <GrowHeightList each={rows}>
          {(row) => {
            const isNew = isLoaded;
            return <MessageRow {...props} row={row} isNew={isNew} />;
          }}
        </GrowHeightList>
      </div>
    </div>
  );
}

type MessageFieldProps = {
  instance: GroupCallInstance,
  open: boolean,
  onClose: () => void,
  overlayRoot: () => HTMLElement,
  onHeight: (height: number) => void,
  send: (text: TextWithEntities, onError: () => void) => void,
  onEmpty: (empty: boolean) => void
};

/** The reactions over the empty field, as in stories: the one picked is sent as a message */
function MessageReactions(props: {
  instance: GroupCallInstance,
  onFinish: (picked: MaybePromise<Reaction | undefined>) => void
}) {
  const middleware = createMiddleware().get();
  const menu = new ChatReactionsMenu({
    managers: props.instance.managers,
    type: 'horizontal',
    middleware,
    onFinish: (picked) => props.onFinish(picked),
    takesFocus: true,
    openSide: 'top',
    night: true
  });

  onMount(() => menu.init());

  onCleanup(() => {
    menu.closeExpanded();
    menu.cleanup();
  });

  // a press leaves the focus in the field: without it they would go before the click
  return (
    <div class="group-call-message-reactions" onMouseDown={(e) => e.preventDefault()}>
      {menu.widthContainer}
    </div>
  );
}

/** The field under the call's buttons; it stays open after a message is sent, as on phones. */
export function GroupCallMessageField(props: Omit<MessageFieldProps, 'send' | 'onEmpty'>) {
  // They cover the buttons, so they are there only while the focus is, as in the desktop app, and once a message
  // is sent not till the field is come to again: there the field closes with it
  const [wantsReactions, setWantsReactions] = createSignal(false);
  const [isPicking, setIsPicking] = createSignal(false);

  const onFocusChange = (e: FocusEvent & {currentTarget: HTMLElement}) => {
    if(e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setWantsReactions(e.type === 'focusin' && !props.instance.messageDraft?.text);
  };

  // one the server refuses is marked in the list; this one never got there (its encryption failed)
  const send = (text: TextWithEntities, onError?: () => void) => {
    props.instance.sendMessage(text).catch((err) => {
      console.error('group call message failed', err);
      onError?.();
      toastNew({langPackKey: 'VoiceChat.Message.Error'});
    });
  };

  const onFinish = async(picked: MaybePromise<Reaction | undefined>) => {
    const {instance} = props;
    // the full list takes the focus
    setIsPicking(true);
    const reaction = await picked;
    const text = await reactionToMessage(reaction, instance.managers);
    setIsPicking(false);
    if(!text) return;
    // the full list lets some of them be picked, and the others would not see it
    if(reaction?._ === 'reactionCustomEmoji' && !rootScope.premium) {
      hotReloadGuard.showPremiumPopup({feature: 'animated_emoji'});
      return;
    }

    send(text);
    props.onClose();
  };

  return (
    <div class="group-call-message-input" onFocusIn={onFocusChange} onFocusOut={onFocusChange}>
      <AnimatedShow
        when={props.open && (wantsReactions() || isPicking())}
        animationOptions={getAnimatedOptions()}
        keyframes={CROSS_FADE_KEYFRAMES}
      >
        <MessageReactions instance={props.instance} onFinish={onFinish} />
      </AnimatedShow>
      <AnimatedShow
        when={props.open}
        animationOptions={getAnimatedOptions(liteMode.isAvailable('motion') ? getTransition('standard').duration : undefined)}
        keyframes={FIELD_KEYFRAMES}
      >
        <MessageField {...props} send={send} onEmpty={setWantsReactions} />
      </AnimatedShow>
    </div>
  );
}

function MessageField(props: MessageFieldProps) {
  const appConfig = useAppConfig();
  let element!: HTMLDivElement;
  let inputField!: InputFieldAnimated;

  const getText = (): TextWithEntities => {
    const {value, entities} = getRichValueWithCaret(inputField.input, true, false);
    return {_: 'textWithEntities', text: value, entities: (entities || []).filter(isGroupCallMessageEntity)};
  };

  const send = (click?: MouseEvent) => {
    // one longer than a message may be stays in the field, which shows by how much
    if(!inputField.isValid()) return;
    const text = getText();
    if(!text.text.trim()) return;
    // at once: the emptied field asks for the reactions
    batch(() => {
      inputField.value = '';
      // Typing with Send focused would go to the chat behind the call.
      if(click) placeCaretAtEnd(inputField.input);
      props.onEmpty(false);
    });
    props.send(text, () => {
      if(inputField.isEmpty()) inputField.value = text;
    });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // * not one an emoji suggestion was picked with
    if(isSendShortcutPressed(e) && (!e.defaultPrevented || isSendShortcutLeft(e))) {
      e.preventDefault();
      send();
    }
  };

  // its emoji are those of the account on the screen, which is the call's (showCallAccount)
  subscribeOn(rootScope)('account_switched', () => props.onClose());

  const field = (
    <div ref={element} class="group-call-message-field">
      <InputFieldMessage
        placeholder="VoiceChat.Message.Placeholder"
        withLinebreaks={false}
        maxLength={appConfig.group_call_message_length_limit ?? DEFAULT_LENGTH_LIMIT}
        canHaveFormatting={MESSAGE_FORMATTING}
        sendOnShortcut
        overlayRoot={props.overlayRoot}
        ref={(ref) => inputField = ref}
        btnProps={{onClick: send, ref: () => {}}}
      />
    </div>
  );

  onMount(() => {
    // the call's blue, as in the day theme: the night one's own is purple, out of place among the call's buttons
    themeController.applyAppColor({name: 'primary-color', hex: customProperties.getProperty('gc-blue-text-color'), element, isNight: true});
    if(props.instance.messageDraft) inputField.value = props.instance.messageDraft;
    inputField.input.addEventListener('input', () => {
      props.instance.messageDraft = getText();
      props.onEmpty(inputField.isEmpty());
    });
    inputField.input.addEventListener('keydown', onKeyDown);
  });

  createEffect(() => {
    if(!props.open) return;
    const navigationItem: NavigationItem = {
      type: 'group-call-message',
      noBlurOnPop: Modes.a11y,
      onPop: () => props.onClose()
    };
    appNavigationController.pushItem(navigationItem);
    const unobserve = observeResize(element, () => props.onHeight(element.offsetHeight));
    inputField.input.focus();
    placeCaretAtEnd(inputField.input, true);

    onCleanup(() => {
      appNavigationController.removeItem(navigationItem);
      unobserve();
      props.onHeight(0);
    });
  });

  return field;
}
