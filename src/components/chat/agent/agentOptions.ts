import type {LangPackKey} from '@lib/langPack';
import {createRoot} from 'solid-js';
import {createStore, produce} from 'solid-js/store';
import type {ActiveAccountNumber} from '@lib/accounts/types';

export type AgentModel = {
  id: string,
  title: string,
  fullTitle: string,
  subtitle: string,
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
  providers?: AgentProviderId[]
};

const [agentOptions, setAgentOptions] = createRoot(() => createStore<{[key: string]: AgentChatOptions}>({}));

// The built-in bot has the same peer ID on every account.
const optionsKey = (peerId: PeerId, account: ActiveAccountNumber) => `${account}:${peerId}`;

function updateAgentOptions(peerId: PeerId, account: ActiveAccountNumber, update: (options: AgentChatOptions) => void) {
  setAgentOptions(produce((state) => update(state[optionsKey(peerId, account)] ??= {})));
}

export function getAgentSelection(peerId: PeerId, account: ActiveAccountNumber): AgentSelection {
  return agentOptions[optionsKey(peerId, account)]?.selection || DEFAULT_SELECTION;
}

export function setAgentSelection(peerId: PeerId, account: ActiveAccountNumber, selection: Partial<AgentSelection>) {
  updateAgentOptions(peerId, account, (options) => {
    options.selection = {...(options.selection || DEFAULT_SELECTION), ...selection};
  });
}

export function agentNeedsKey(peerId: PeerId, account: ActiveAccountNumber): boolean {
  return !getAgentProviders(peerId, account).length;
}

export function getAgentProviders(peerId: PeerId, account: ActiveAccountNumber): AgentProviderId[] {
  return agentOptions[optionsKey(peerId, account)]?.providers || [];
}

export function connectAgentProvider(peerId: PeerId, account: ActiveAccountNumber, provider: AgentProviderId) {
  updateAgentOptions(peerId, account, (options) => {
    options.providers = [provider, ...(options.providers || []).filter((id) => id !== provider)];
  });
}

export function isAgentMaxEffort(effort: AgentEffort) {
  return effort.id === AGENT_EFFORTS[AGENT_MAX_EFFORT_INDEX].id;
}
