import type {LangPackKey} from '@lib/langPack';
import {createRoot} from 'solid-js';
import {createStore, produce} from 'solid-js/store';
import type {ActiveAccountNumber} from '@lib/accounts/types';

/**
 * The model and the effort an agent's chat shows, and whether its agent has a provider key yet. The agent API is not
 * on the server for this client's layer, so these are the iOS build's test values (`AgentChatPlaceholderOptions`),
 * kept in memory per chat until `agent.getModels` and the agent settings take over: nothing here reaches Telegram.
 */

export type AgentModel = {
  id: string,
  /** The composer's chip: "Opus 5.5" */
  title: string,
  /** The chat title's subtitle: "Claude Opus 5.5" */
  fullTitle: string,
  /** The model menu's line under the title */
  subtitle: string,
  /** Not every model takes an effort: without one the chip shows none and the menu has no effort slider */
  effortSupported: boolean
};

export type AgentEffort = {
  id: 'low' | 'medium' | 'high' | 'xhigh' | 'max',
  langKey: LangPackKey
};

export type AgentProviderId = 'anthropic' | 'openai' | 'google' | 'xai' | 'openrouter';

export type AgentSelection = {
  model: AgentModel,
  effort: AgentEffort
};

export const AGENT_MODELS: AgentModel[] = [
  {id: 'fable', title: 'Fable 5.1', fullTitle: 'Claude Fable 5.1', subtitle: 'Most capable for ambitious work', effortSupported: true},
  {id: 'opus', title: 'Opus 5.5', fullTitle: 'Claude Opus 5.5', subtitle: 'Deep reasoning for complex tasks', effortSupported: true},
  {id: 'sonnet', title: 'Sonnet 5.5', fullTitle: 'Claude Sonnet 5.5', subtitle: 'Smart and fast for everyday use', effortSupported: true},
  {id: 'haiku', title: 'Haiku 5.5', fullTitle: 'Claude Haiku 5.5', subtitle: 'Fastest for quick answers', effortSupported: true}
];

/** The effort slider's steps, lowest first */
export const AGENT_EFFORTS: AgentEffort[] = [
  {id: 'low', langKey: 'AgentChat.Effort.Low'},
  {id: 'medium', langKey: 'AgentChat.Effort.Medium'},
  {id: 'high', langKey: 'AgentChat.Effort.High'},
  {id: 'xhigh', langKey: 'AgentChat.Effort.ExtraHigh'},
  {id: 'max', langKey: 'AgentChat.Effort.Max'}
];

export const AGENT_MAX_EFFORT_INDEX = AGENT_EFFORTS.length - 1;

const DEFAULT_SELECTION: AgentSelection = {
  model: AGENT_MODELS[1],
  effort: AGENT_EFFORTS[2]
};

type AgentChatOptions = {
  selection?: AgentSelection,
  /** Connected providers, the active one first; none means the composer offers to connect one */
  providers?: AgentProviderId[]
};

const [agentOptions, setAgentOptions] = createRoot(() => createStore<{[key: string]: AgentChatOptions}>({}));

// * kept per account as well: the built-in Agent bot has the same id on every account the tab is signed in to
// * the account is the chat's own, not the tab's now: a switch between a request and its save must not move it
const optionsKey = (peerId: PeerId, account: ActiveAccountNumber) => `${account}:${peerId}`;

/** Changes the chat's options, made the first time they are changed */
function updateAgentOptions(peerId: PeerId, account: ActiveAccountNumber, update: (options: AgentChatOptions) => void) {
  setAgentOptions(produce((state) => update(state[optionsKey(peerId, account)] ??= {})));
}

/** The chat's model and effort: its own choice, or Opus 5.5 at High until one is made. Reactive */
export function getAgentSelection(peerId: PeerId, account: ActiveAccountNumber): AgentSelection {
  return agentOptions[optionsKey(peerId, account)]?.selection || DEFAULT_SELECTION;
}

export function setAgentSelection(peerId: PeerId, account: ActiveAccountNumber, selection: Partial<AgentSelection>) {
  updateAgentOptions(peerId, account, (options) => {
    options.selection = {...(options.selection || DEFAULT_SELECTION), ...selection};
  });
}

/**
 * Whether the chat's agent has no provider key yet: its composer's chip reads "Connect Model" and opens the connect
 * popup, and the chat has no model to name in its title. The account's Agent bot starts without one, as on iOS.
 * Reactive
 */
export function agentNeedsKey(peerId: PeerId, account: ActiveAccountNumber): boolean {
  return !getAgentProviders(peerId, account).length;
}

export function getAgentProviders(peerId: PeerId, account: ActiveAccountNumber): AgentProviderId[] {
  return agentOptions[optionsKey(peerId, account)]?.providers || [];
}

/** A provider connected in the connect popup becomes the active one */
export function connectAgentProvider(peerId: PeerId, account: ActiveAccountNumber, provider: AgentProviderId) {
  updateAgentOptions(peerId, account, (options) => {
    options.providers = [provider, ...(options.providers || []).filter((id) => id !== provider)];
  });
}

export function isAgentMaxEffort(effort: AgentEffort) {
  return effort.id === AGENT_EFFORTS[AGENT_MAX_EFFORT_INDEX].id;
}
