import {createComputed, createEffect, createMemo, createSignal, onCleanup, onMount, Show} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import type {TextWithEntities} from '@layer';
import type {MarkupTooltipTypes} from '@components/chat/markupTooltip';
import type {GroupCallChatMessage} from '@appManagers/appGroupCallMessagesManager';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import type InputFieldAnimated from '@components/inputFieldAnimated';
import rootScope from '@lib/rootScope';
import {i18n} from '@lib/langPack';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import Modes from '@config/modes';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {AvatarNewTsx} from '@components/avatarNew';
import InputFieldMessage from '@components/inputFieldMessage';
import PeerTitle from '@components/peerTitle';
import {observeResize} from '@components/resizeObserver';
import {toastNew} from '@components/toast';
import {getAnimatedOptions} from '@helpers/dom/crossfadeContent';
import customProperties from '@helpers/dom/customProperties';
import liteMode from '@helpers/liteMode';
import themeController from '@helpers/themeController';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import isSendShortcutPressed, {isSendShortcutLeft} from '@helpers/dom/isSendShortcutPressed';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {AnimationList} from '@helpers/solid/animationList';
import {GrowHeightList} from '@helpers/solid/animations';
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

function MessageRow(props: {row: GroupCallChatMessage, instance: GroupCallInstance}) {
  const text = createMemo(() => {
    const {text, entities} = wrapTextWithEntities(props.row.text);
    return wrapRichText(text.replace(/\n/g, ' '), {
      entities,
      noLinks: true,
      textColor: 'white',
      middleware: createMiddleware().get()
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
          <bdi>{text()}</bdi>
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
export function GroupCallMessages(props: {instance: GroupCallInstance}) {
  const [rows, setRows] = createStore<GroupCallChatMessage[]>([]);

  const load = async() => {
    const {instance} = props;
    const messages = await instance.managers.appGroupCallMessagesManager.getMessages(instance.id);
    // the server cannot slip a plain message in among a conference's encrypted ones
    const shown = instance.isConference ? messages.filter((message) => message.encrypted) : messages;
    setRows(reconcile(shown, {key: 'key'}));
  };

  void load();
  subscribeOn(rootScope)('group_call_messages', ({callId}) => {
    if(callId === props.instance.id) void load();
  });

  return (
    <div class="group-call-messages no-scrollbar">
      <div role="log" aria-label={i18n('VoiceChat.Messages').textContent}>
        <GrowHeightList each={rows}>
          {(row) => <MessageRow row={row} instance={props.instance} />}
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
  onHeight: (height: number) => void
};

/** The field under the call's buttons; it stays open after a message is sent, as on phones. */
export function GroupCallMessageField(props: MessageFieldProps) {
  // through its leaving too: the editor's text goes with the editor
  const [mounted, setMounted] = createSignal(false);
  createComputed(() => props.open && setMounted(true));

  return (
    <Show when={mounted()}>
      <MessageField {...props} onLeft={() => setMounted(props.open)} />
    </Show>
  );
}

function MessageField(props: MessageFieldProps & {onLeft: () => void}) {
  const appConfig = useAppConfig();
  let element!: HTMLDivElement;
  let inputField!: InputFieldAnimated;

  const getText = (): TextWithEntities => {
    const {value, entities} = getRichValueWithCaret(inputField.input, true, false);
    return {_: 'textWithEntities', text: value, entities: (entities || []).filter(isGroupCallMessageEntity)};
  };

  const send = () => {
    // one longer than a message may be stays in the field, which shows by how much
    if(!inputField.isValid()) return;
    const text = getText();
    if(!text.text.trim()) return;
    inputField.value = '';
    // one the server refuses is marked in the list; this one never got there (its encryption failed)
    props.instance.sendMessage(text).catch((err) => {
      console.error('group call message failed', err);
      if(inputField.isEmpty()) inputField.value = text;
      toastNew({langPackKey: 'VoiceChat.Message.Error'});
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
    inputField.input.addEventListener('input', () => props.instance.messageDraft = getText());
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
    element.inert = false;
    inputField.input.focus();
    placeCaretAtEnd(inputField.input, true);

    onCleanup(() => {
      appNavigationController.removeItem(navigationItem);
      unobserve();
      props.onHeight(0);
      const {ownerDocument} = element;
      if(element.contains(ownerDocument.activeElement)) blurActiveElement(ownerDocument);
      element.inert = true;
    });
  });

  return (
    <AnimationList
      animationOptions={getAnimatedOptions(liteMode.isAvailable('motion') ? getTransition('standard').duration : undefined)}
      keyframes={FIELD_KEYFRAMES}
      mode="add-remove"
      appear
      onAfterExit={props.onLeft}
    >
      {props.open && field}
    </AnimationList>
  );
}
