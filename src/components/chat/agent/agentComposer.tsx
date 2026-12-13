import type {ActiveAccountNumber} from '@lib/accounts/types';
import {Accessor, createEffect, createMemo, createRoot, For, JSX, on, Show} from 'solid-js';
import A11yButton from '@components/a11yButton';
import {IconTsx} from '@components/iconTsx';
import createContextMenu from '@helpers/dom/createContextMenu';
import {positionFloatingMenu} from '@helpers/positionMenu';
import onRangeInlineArrowKey from '@helpers/dom/onRangeInlineArrowKey';
import classNames from '@helpers/string/classNames';
import {createStepMarks, getStepIndex} from '@helpers/solid/stepSlider';
import {Middleware} from '@helpers/middleware';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import I18n, {i18n} from '@lib/langPack';
import {
  AGENT_EFFORTS,
  AGENT_MAX_EFFORT_INDEX,
  AGENT_MODELS,
  AgentModel,
  agentNeedsKey,
  getAgentSelection,
  isAgentMaxEffort,
  setAgentSelection
} from '@components/chat/agent/agentOptions';

/**
 * The agent composer's controls (Telegram for iOS: `AgentComposerToolbarView`): one chip for the model and the effort
 * ("Opus 5.5 High": the model in the text colour, the effort in gray, violet at Max) under the field, which opens a
 * menu of the models with the effort slider under them. While the agent has no provider key the chip reads "Connect
 * Model" and opens the connect popup instead.
 */

/** The row the agent composer's controls take under the text, in px: what the composer grows by (`ChatInput`) */
export const AGENT_COMPOSER_TOOLBAR_HEIGHT = 40;

function effortIndex(peerId: PeerId, account: ActiveAccountNumber) {
  const {effort} = getAgentSelection(peerId, account);
  return Math.max(0, AGENT_EFFORTS.findIndex((item) => item.id === effort.id));
}

export function AgentModelChip(props: {
  peerId: Accessor<PeerId>,
  /** The account of the chat, which the options are kept under */
  account: ActiveAccountNumber,
  ref?: (element: HTMLElement) => void
}) {
  const selection = () => getAgentSelection(props.peerId(), props.account);
  const needsKey = () => agentNeedsKey(props.peerId(), props.account);
  const hasEffort = () => !needsKey() && selection().model.effortSupported;
  const isMax = () => hasEffort() && isAgentMaxEffort(selection().effort);
  // * "Model and effort: Opus 5.5, High": what the chip shows and what it is for
  const label = () => {
    if(needsKey()) {
      return I18n.format('AgentChat.ConnectModel', true);
    }

    const {model, effort} = selection();
    const value = hasEffort() ? `${model.title}, ${I18n.format(effort.langKey, true)}` : model.title;
    return `${I18n.format('AgentChat.ChooseModel', true)}: ${value}`;
  };

  return (
    <A11yButton
      ref={props.ref}
      ripple
      role="button"
      class={classNames('agent-model-chip', isMax() && 'is-max', needsKey() && 'is-connect')}
      aria-label={label()}
    >
      <Show
        when={!needsKey()}
        fallback={
          <>
            <IconTsx icon="plus" class="agent-model-chip-icon" />
            <span class="agent-model-chip-title">{i18n('AgentChat.ConnectModel')}</span>
          </>
        }
      >
        <span class="agent-model-chip-title">{selection().model.title}</span>
        <Show when={hasEffort()}>
          <span class="agent-model-chip-effort">{i18n(selection().effort.langKey)}</span>
        </Show>
      </Show>
    </A11yButton>
  );
}

function AgentModelMenuItem(props: {model: AgentModel, isSelected: Accessor<boolean>}) {
  // * classList, not a class written whole: the menu marks the element as its item's text (`btn-menu-item-text`)
  return (
    <span class="agent-model-menu-item" classList={{'is-selected': props.isSelected()}}>
      <span class="agent-model-menu-item-text">
        <span class="agent-model-menu-item-title">{props.model.title}</span>
        <span class="agent-model-menu-item-subtitle">{props.model.subtitle}</span>
      </span>
      <IconTsx icon="check" class="agent-model-menu-item-check" />
    </span>
  );
}

/**
 * How hard the agent thinks: five steps, Low to Max. A native range lies over the drawn track, so dragging, the keys and
 * assistive technology all work as they do on any slider; the drawn knob follows its value. Max is violet and glows.
 */
export function AgentEffortSlider(props: {peerId: Accessor<PeerId>, account: ActiveAccountNumber}) {
  const index = () => effortIndex(props.peerId(), props.account);
  const isMax = () => index() === AGENT_MAX_EFFORT_INDEX;
  const {isActive} = createStepMarks(index);
  const effortTitle = () => i18n(AGENT_EFFORTS[index()].langKey);

  const onInput: JSX.EventHandler<HTMLInputElement, InputEvent> = (event) => {
    const effort = AGENT_EFFORTS[getStepIndex(event.currentTarget.valueAsNumber, AGENT_EFFORTS.length)];
    if(effort.id !== getAgentSelection(props.peerId(), props.account).effort.id) {
      setAgentSelection(props.peerId(), props.account, {effort});
    }
  };

  // * classList, as on a model's item: the menu adds a class of its own here
  return (
    <div
      class="agent-effort"
      classList={{'is-max': isMax()}}
      style={{'--agent-effort-value': index() / AGENT_MAX_EFFORT_INDEX}}
    >
      <div class="agent-effort-header">
        <span class="agent-effort-label">{i18n('AgentChat.Effort')}</span>
        <span class="agent-effort-value">{effortTitle()}</span>
      </div>
      <div class="agent-effort-slider">
        <div class="agent-effort-track">
          <div class="agent-effort-fill" />
          <For each={AGENT_EFFORTS}>
            {(_, i) => (
              <span
                class={classNames('agent-effort-dot', isActive(i()) && 'is-filled')}
                style={{'--agent-effort-dot': i() / AGENT_MAX_EFFORT_INDEX}}
              />
            )}
          </For>
        </div>
        <div class="agent-effort-knob" />
        <input
          class="agent-effort-input"
          type="range"
          min={0}
          max={AGENT_MAX_EFFORT_INDEX}
          step={1}
          value={index()}
          aria-label={I18n.format('AgentChat.Effort', true)}
          aria-valuetext={I18n.format(AGENT_EFFORTS[index()].langKey, true)}
          onInput={onInput}
          onKeyDown={onRangeInlineArrowKey}
        />
      </div>
    </div>
  );
}

/**
 * Hangs the model menu on the chip: the models, each with its line under the title and a check on the one in use, and
 * the effort slider under a separator when the model takes an effort. The menu stands above the chip, at its start.
 * A chip that offers to connect a key opens the connect popup instead (`onConnect`).
 */
export function attachAgentModelMenu(options: {
  chip: HTMLElement,
  peerId: Accessor<PeerId>,
  /** The account of the chat, which the options are kept under */
  account: ActiveAccountNumber,
  middleware: Middleware,
  onConnect: () => void
}) {
  const {chip, peerId, account, middleware, onConnect} = options;

  // * the items' contents are kept for the life of the chip: the menu is built anew on every opening, around them
  const dispose = createRoot((dispose) => {
    // * a memo, as the selection is a new object on every change, an effort's included
    const effortSupported = createMemo(() => getAgentSelection(peerId(), account).model.effortSupported);
    const modelItems = AGENT_MODELS.map((model) => {
      const isSelected = () => getAgentSelection(peerId(), account).model.id === model.id;
      const element = unwrapSolidElement(<AgentModelMenuItem model={model} isSelected={isSelected} />) as HTMLElement;
      return {model, element, isSelected};
    });
    const sliderElement = unwrapSolidElement(<AgentEffortSlider peerId={peerId} account={account} />) as HTMLElement;

    const menu = createContextMenu({
      buttons: [
        ...modelItems.map(({model, element, isSelected}) => ({
          textElement: element,
          className: 'agent-model-menu-model',
          chosen: isSelected,
          onClick: () => setAgentSelection(peerId(), account, {model})
        })),
        {
          textElement: sliderElement,
          className: 'agent-model-menu-effort',
          separator: true,
          // * a slider, not an action: no menu item role, and a click on it keeps the menu open
          onClick: undefined,
          verify: effortSupported
        }
      ],
      listenTo: chip,
      listenForClick: true,
      middleware,
      cancelOnOpenFalse: true,
      onOpen: () => {
        if(agentNeedsKey(peerId(), account)) {
          onConnect();
          return false;
        }
      },
      onElementReady: (element) => {
        element.classList.add('agent-model-menu');
      },
      position: (_, element, target) => {
        positionFloatingMenu(target.getBoundingClientRect(), element, 'top-start', [0, 8]);
      }
    });

    // * what the chip opens: the connect popup while there is no key, the menu after (`createContextMenu` has set the
    // * chip up as a menu's button, whatever it opens)
    createEffect(() => {
      chip.setAttribute('aria-haspopup', agentNeedsKey(peerId(), account) ? 'dialog' : 'menu');
    });

    // * a model with an effort for one without (or back) changes what the menu holds: it is closed rather than left
    // * stale
    createEffect(on(effortSupported, () => menu.close(), {defer: true}));

    return () => {
      menu.close();
      menu.destroy();
      dispose();
    };
  });

  middleware.onDestroy(dispose);
  return dispose;
}
