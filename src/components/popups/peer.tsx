import PopupElement, {addCancelButton, createPopup, PopupButton, PopupOptions} from '@components/popups/indexTsx';
import {i18n, LangPackKey} from '@lib/langPack';
import CheckboxField, {CheckboxFieldOptions} from '@components/checkboxField';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {AvatarNewTsx} from '@components/avatarNew';
import rootScope from '@lib/rootScope';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import InputField from '@components/inputField';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import RowTsx from '@components/rowTsx';
import {createSignal, For, JSX, onMount, Show} from 'solid-js';
import {subscribeOn} from '@helpers/solid/subscribeOn';

export type PopupPeerButtonCallbackCheckboxes = Set<LangPackKey>;
export type PopupPeerButtonCallback = (e: MouseEvent, checkboxes?: PopupPeerButtonCallbackCheckboxes) => MaybePromise<boolean | void>;
export type PopupPeerButton = Omit<PopupButton, 'callback'> & Partial<{
  callback: PopupPeerButtonCallback,
  onlyWithCheckbox: PopupPeerCheckboxOptions,
  isSecondary: boolean,
  preloader: boolean
}>;
// the caption belongs to the row the popup builds around the checkbox, not to the checkbox itself;
// `text` doubles as the checkbox's identity in the button callbacks
export type PopupPeerCheckboxOptions = CheckboxFieldOptions & {
  text?: LangPackKey,
  textArgs?: any[],
  checkboxField?: CheckboxField
};

export type PopupPeerOptions = PopupOptions & Partial<{
  managers: AppManagers,
  peerId: PeerId,
  threadId: number,
  /** The peer's account, when the tab may show another one meanwhile (a call's). */
  accountNumber: ActiveAccountNumber,
  // for a peer the plain avatar can't draw on its own (a Community and its decoration);
  // the caller owns it and its teardown
  avatar: HTMLElement,
  title: string | HTMLElement | DocumentFragment,
  titleLangKey: LangPackKey,
  titleLangArgs: any[],
  noTitle: boolean,
  noHeader: boolean,
  body: boolean,
  description: Parameters<typeof setInnerHTML>[1] | true,
  descriptionRaw: string,
  descriptionLangKey: LangPackKey,
  descriptionLangArgs: any[],
  buttons: Array<PopupPeerButton>,
  footer: boolean,
  checkboxes: Array<PopupPeerCheckboxOptions>,
  inputField: InputField,
  content: JSX.Element,
  contentBefore: JSX.Element,
  deferShow: boolean,
  scrollable: boolean
}>;

export function wrapPopupDescription(key?: LangPackKey, args?: any[]) {
  const p = document.createElement('p');
  p.classList.add('popup-description');
  if(key) p.append(i18n(key, args));
  return p;
}

function Description(props: {options: PopupPeerOptions}) {
  const {options} = props;
  const p = wrapPopupDescription(options.descriptionLangKey, options.descriptionLangArgs);
  if(!options.descriptionLangKey) {
    // `setInnerHTML` also marks the direction, which the raw text relies on
    if(options.description && options.description !== true) setInnerHTML(p, options.description);
    else if(options.descriptionRaw) p.append(wrapEmojiText(options.descriptionRaw));
  }

  return p;
}

export type PopupPeerHandle = {show: () => void, hide: () => void};

export default function showPeerPopup(className: string, options: PopupPeerOptions = {}): PopupPeerHandle {
  const buttons = options.buttons && addCancelButton(options.buttons as PopupButton[]) as PopupPeerButton[];
  const {checkboxes, inputField} = options;
  const hasDescription = !!(options.descriptionLangKey || options.description || options.descriptionRaw);
  const [show, setShow] = createSignal(!options.deferShow);

  createPopup(() => {
    const checkedSet = () => {
      const set: PopupPeerButtonCallbackCheckboxes = new Set();
      checkboxes?.forEach((checkbox) => {
        if(checkbox.checkboxField?.checked && checkbox.text) {
          set.add(checkbox.text);
        }
      });
      return set;
    };

    const [inputValid, setInputValid] = createSignal(!inputField || inputField.isValid());
    if(inputField) {
      subscribeOn(inputField.input)('input', () => setInputValid(inputField.isValid()));
    }

    const Buttons = (props: {buttons: PopupPeerButton[]}) => {
      const {buttons} = props;
      const confirmButton = buttons.length === 1 ? buttons[0] :
        buttons.length === 2 ? buttons.find((button) => !button.isCancel) : undefined;
      const inputButton = inputField && buttons.find((button) => !button.isCancel);

      const renderButton = (button: PopupPeerButton) => {
        const gate = button.onlyWithCheckbox;
        const [gateChecked, setGateChecked] = createSignal(!gate);
        if(gate) {
          onMount(() => {
            const checkboxField = gate.checkboxField;
            if(!checkboxField) return;
            setGateChecked(checkboxField.checked);
            subscribeOn(checkboxField.input)('change', () => setGateChecked(checkboxField.checked));
          });
        }

        const props: Omit<Parameters<typeof PopupElement.Button>[0], 'danger'> = {
          // read live, as `isDanger` below: a caller's getter can change what the button does and says
          get langKey() {
            return button.langKey;
          },
          get langArgs() {
            return button.langArgs;
          },
          cancel: button.isCancel,
          noRipple: button.noRipple,
          iconLeft: button.iconLeft,
          iconRight: button.iconRight,
          get disabled() {
            return !gateChecked() || (button === inputButton && !inputValid());
          },
          confirm: button === confirmButton,
          preloader: button.preloader,
          ref: (element) => button.element = element,
          // read at click time: a caller can swap the callback while the popup is up
          callback: (e) => button.callback?.(e, checkboxes && checkedSet()),
          children: button.text
        };

        return options.footer ? (
          <PopupElement.FooterButton
            {...props}
            color={button.isDanger ? 'danger' : button.isSecondary ? 'secondary' : 'primary'}
          />
        ) : (
          <PopupElement.Button {...props} danger={button.isDanger} />
        );
      };

      return options.footer ? (
        <PopupElement.Footer>
          <For each={buttons}>{renderButton}</For>
        </PopupElement.Footer>
      ) : (
        <PopupElement.Buttons class={buttons.length >= 3 ? 'is-vertical-layout' : undefined}>
          <For each={buttons}>{renderButton}</For>
        </PopupElement.Buttons>
      );
    };

    const content = (
      <>
        {options.contentBefore}
        <Show when={hasDescription}>
          <Description options={options} />
        </Show>
        {inputField?.container}
        <For each={checkboxes}>{(checkbox) => (
          <RowTsx class="popup-peer-checkbox-row">
            <Show when={checkbox.text}>
              {(text) => <RowTsx.Title>{i18n(text(), checkbox.textArgs)}</RowTsx.Title>}
            </Show>
            <RowTsx.CheckboxField>
              <CheckboxFieldTsx
                {...checkbox}
                ref={(checkboxField) => checkbox.checkboxField = checkboxField}
              />
            </RowTsx.CheckboxField>
          </RowTsx>
        )}</For>
        {options.content}
      </>
    );

    return (
      <PopupElement
        {...options}
        class={'popup-peer' + (className ? ' ' + className : '')}
        show={show()}
        containerClass={checkboxes ? 'have-checkbox' : undefined}
        closable={options.closable ?? true}
        initialFocus={options.initialFocus ?? (inputField && (() => inputField.input))}
        old
      >
        <Show when={!options.noHeader}>
          <PopupElement.Header>
            <Show when={options.avatar} fallback={options.peerId && <PeerAvatar options={options} />}>
              {options.avatar}
            </Show>
            <Show when={!options.noTitle}>
              <PopupElement.Title>{title(options)}</PopupElement.Title>
            </Show>
          </PopupElement.Header>
        </Show>
        {options.body ? <PopupElement.Body>{content}</PopupElement.Body> :
          options.scrollable ? <PopupElement.Scrollable>{content}</PopupElement.Scrollable> : content}
        {buttons && <Buttons buttons={buttons} />}
      </PopupElement>
    );
  });

  return {show: () => setShow(true), hide: () => setShow(false)};
}

function PeerAvatar(props: {options: PopupPeerOptions}) {
  const {peerId, threadId} = props.options;
  const isSavedDialog = !!(peerId === rootScope.myId && threadId);
  return (
    <AvatarNewTsx
      size={32}
      isDialog
      peerId={isSavedDialog ? threadId : peerId}
      threadId={isSavedDialog ? undefined : threadId}
      meAsNotes={isSavedDialog}
      accountNumber={props.options.accountNumber}
    />
  );
}

function title(options: PopupPeerOptions): JSX.Element {
  if(options.titleLangKey || !options.title) {
    return i18n(options.titleLangKey || 'AppName', options.titleLangArgs);
  }

  if(options.title instanceof HTMLElement || options.title instanceof DocumentFragment) {
    return options.title;
  }

  return options.title || '';
}
