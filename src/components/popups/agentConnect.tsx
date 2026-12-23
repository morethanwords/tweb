import {batch, createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show} from 'solid-js';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {TransitionSliderTsx} from '@components/transitionTsx';
import {AutoHeight} from '@components/autoHeight';
import TransitionSlider from '@components/transition';
import Section from '@components/section';
import Row from '@components/rowTsx';
import {IconTsx} from '@components/iconTsx';
import InputField from '@components/inputField';
import {putPreloader} from '@components/putPreloader';
import {toastNew} from '@components/toast';
import AgentProviderIcon from '@components/chat/agent/agentProviderIcon';
import {AGENT_PROVIDERS, AgentProvider} from '@components/chat/agent/agentProviders';
import {AgentProviderId, connectAgentProvider, getAgentProviders} from '@components/chat/agent/agentOptions';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {I18nTsx} from '@helpers/solid/i18n';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import pause from '@helpers/schedulers/pause';
import classNames from '@helpers/string/classNames';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import {_i18n, i18n} from '@lib/langPack';
import Modes from '@config/modes';
import styles from '@components/popups/agentConnect.module.scss';

/** Sandbox only, like iOS's `AgentConnectDemoSource`. Never store or send the entered key. */
const CONNECT_DELAY = 1000;
const MIN_KEY_LENGTH = 8;

export type AgentConnectPopupOptions = {
  peerId: PeerId,
  account: ActiveAccountNumber,
  onConnected?: (provider: AgentProviderId) => void
};

function ProviderRowParts(props: {provider: AgentProvider}) {
  return (
    <>
      <Row.Media>
        <AgentProviderIcon provider={props.provider.id} size={36} />
      </Row.Media>
      <Row.Title>{props.provider.title}</Row.Title>
      <Row.Subtitle>{props.provider.manyModels ? i18n('AgentConnect.ManyModels') : props.provider.vendor}</Row.Subtitle>
    </>
  );
}

function KeyPage(props: {
  provider: AgentProvider,
  active: boolean,
  inputRef: (input: HTMLInputElement) => void,
  onConnected: () => void
}) {
  const popup = usePopupContext();
  const [hasKey, setHasKey] = createSignal(false);
  const [connecting, setConnecting] = createSignal(false);
  const [invalid, setInvalid] = createSignal(false);
  let attempt = 0;

  const nameId = createUniqueId();
  const field = new InputField({
    plainText: true,
    placeholder: 'AgentConnect.KeyPlaceholder',
    withLinebreaks: false
  });
  _i18n(field.placeholder, 'AgentConnect.KeyPlaceholder', [props.provider.vendor]);
  const input = field.input as HTMLInputElement;
  input.dir = 'ltr';
  input.setAttribute('aria-labelledby', nameId);
  input.spellcheck = false;
  input.autocapitalize = 'off';
  input.setAttribute('autocorrect', 'off');
  input.enterKeyHint = 'done';
  props.inputRef(input);

  const invalidId = createUniqueId();
  const captionId = createUniqueId();

  input.addEventListener('input', () => {
    ++attempt;
    batch(() => {
      setHasKey(!!input.value.trim());
      setConnecting(false);
      setInvalid(false);
    });
  });

  createEffect(() => {
    const isInvalid = invalid();
    input.classList.toggle('error', isInvalid);
    if(isInvalid) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    input.setAttribute('aria-describedby', isInvalid ? `${invalidId} ${captionId}` : captionId);
  });

  const drop = () => {
    ++attempt;
    input.value = '';
    batch(() => {
      setHasKey(false);
      setConnecting(false);
      setInvalid(false);
    });
  };

  createEffect(on(() => props.active, (active) => !active && drop(), {defer: true}));
  createEffect(on(popup.shown, (shown) => !shown && drop(), {defer: true}));
  onCleanup(drop);

  let button: HTMLButtonElement;
  createEffect(() => {
    if(connecting()) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
  });

  const connect = () => {
    const length = input.value.trim().length;
    if(!length || connecting()) {
      return false;
    }

    const isValid = length >= MIN_KEY_LENGTH;
    const id = ++attempt;
    batch(() => {
      setInvalid(false);
      setConnecting(true);
    });

    pause(CONNECT_DELAY).then(() => {
      if(id !== attempt || popup.destroyed) {
        return;
      }

      setConnecting(false);
      if(!isValid) {
        setInvalid(true);
        placeCaretAtEnd(input);
        return;
      }

      input.value = '';
      props.onConnected();
    });

    return false;
  };

  const keyLink = setBlankToAnchor(document.createElement('a'));
  keyLink.href = props.provider.keyUrl;

  return (
    <div class={styles.page}>
      <Section>
        <Row>
          <ProviderRowParts provider={props.provider} />
        </Row>
      </Section>
      <Section
        name={<span id={nameId}>{i18n('AgentConnect.KeyTitle')}</span>}
        nameRight={invalid() && (
          <span id={invalidId} class={styles.invalid} role="alert">{i18n('AgentConnect.KeyInvalid')}</span>
        )}
        caption={<I18nTsx key="AgentConnect.KeyInfo" args={[keyLink]} />}
        captionRef={(element) => element.id = captionId}
        noMarginBottom
      >
        {field.container}
      </Section>
      <div class={styles.footer}>
        <PopupElement.FooterButton
          ref={(element) => button = element}
          class={classNames(connecting() && styles.connecting)}
          disabled={!hasKey()}
          confirm
          callback={connect}
        >
          <Show when={connecting()} fallback={<I18nTsx key="AgentConnect.Connect" args={[props.provider.title]} />}>
            <span class={styles.progress}>
              <span class={styles.spinner} ref={(element) => putPreloader(element)} />
              <I18nTsx key="AgentConnect.Connecting" />
            </span>
          </Show>
        </PopupElement.FooterButton>
      </div>
    </div>
  );
}

function AgentConnect(props: {options: AgentConnectPopupOptions}) {
  const popup = usePopupContext();
  const [page, setPage] = createSignal(0);
  const [chosen, setChosen] = createSignal<AgentProvider>();
  let chosenRow: HTMLElement, keyInput: HTMLInputElement;

  const providers = createMemo(() => {
    const connected = getAgentProviders(props.options.peerId, props.options.account);
    return AGENT_PROVIDERS.filter((provider) => !connected.includes(provider.id));
  });

  const keyPageNavigationItem: NavigationItem = {
    type: 'popup',
    noBlurOnPop: Modes.a11y,
    onPop: () => void goBack()
  };
  onCleanup(() => appNavigationController.removeItem(keyPageNavigationItem));

  const choose = (provider: AgentProvider, row: HTMLElement) => {
    if(page() !== 0 || popup.destroyed) {
      return;
    }

    chosenRow = row;
    setChosen(provider);
    setPage(1);
    appNavigationController.pushItem(keyPageNavigationItem);
  };

  const goBack = () => {
    if(page() !== 1) {
      return;
    }

    appNavigationController.removeItem(keyPageNavigationItem);
    setPage(0);
  };

  const onConnected = (provider: AgentProvider) => {
    appNavigationController.removeItem(keyPageNavigationItem);
    popup.hide();
    connectAgentProvider(props.options.peerId, props.options.account, provider.id);
    props.options.onConnected?.(provider.id);
    toastNew({langPackKey: 'AgentConnect.Connected', langPackArguments: [provider.title]});
  };

  let titles: HTMLDivElement;
  const title = (
    <div ref={titles} class={classNames('transition slide-fade', styles.titles)}>
      <div class="transition-item">{i18n('AgentConnect.Title')}</div>
      <div class="transition-item">{i18n('AgentConnect.KeyTitle')}</div>
    </div>
  );
  const selectTitle = TransitionSlider({
    content: titles,
    type: 'slide-fade',
    transitionTime: 400,
    isHeavy: false
  });
  createEffect(on(page, (page) => selectTitle(page)));

  return (
    <>
      <PopupElement.Header>
        <PopupElement.CloseButton canGoBack={page() === 1} onBackClick={goBack} />
        <PopupElement.Title class={styles.title}>{title}</PopupElement.Title>
      </PopupElement.Header>
      <PopupElement.Body>
        <AutoHeight overflowHidden>
          <TransitionSliderTsx
            class={styles.pages}
            type="navigation"
            transitionTime={250}
            animateFirst={false}
            currentPage={page()}
            onTransitionEnd={(id) => {
              const shown = popup.shown();
              if(id === 1) {
                shown && keyInput && placeCaretAtEnd(keyInput);
              } else if(page() === 0 && chosen()) {
                setChosen(undefined);
                if(shown && Modes.a11y && chosenRow?.isConnected) {
                  chosenRow.focus();
                }
              }
            }}
          >
            <div class={styles.page}>
              <Section name="AgentConnect.ProviderHeader" caption="AgentConnect.ProviderInfo">
                <For each={providers()}>{(provider) => {
                  let row: HTMLElement;
                  return (
                    <Row ref={row} clickable={() => choose(provider, row)}>
                      <ProviderRowParts provider={provider} />
                      <Row.RightContent class={styles.chevron}>
                        <IconTsx icon="next" />
                      </Row.RightContent>
                    </Row>
                  );
                }}</For>
              </Section>
            </div>
            <Show when={chosen()} keyed>{(provider) => (
              <KeyPage
                provider={provider}
                active={page() === 1}
                inputRef={(input) => keyInput = input}
                onConnected={() => onConnected(provider)}
              />
            )}</Show>
          </TransitionSliderTsx>
        </AutoHeight>
      </PopupElement.Body>
    </>
  );
}

export default function showAgentConnectPopup(options: AgentConnectPopupOptions) {
  createPopup(() => (
    <PopupElement class={styles.popup} closable>
      <AgentConnect options={options} />
    </PopupElement>
  ));
}
