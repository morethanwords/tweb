import type {AgentProviderId} from '@components/chat/agent/agentOptions';

export type AgentProvider = {
  id: AgentProviderId,
  title: string,
  vendor: string,
  keyUrl: string,
  manyModels?: boolean
};

export const AGENT_PROVIDERS: AgentProvider[] = [
  {id: 'anthropic', title: 'Claude', vendor: 'Anthropic', keyUrl: 'https://console.anthropic.com/settings/keys'},
  {id: 'openai', title: 'ChatGPT', vendor: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys'},
  {id: 'google', title: 'Gemini', vendor: 'Google', keyUrl: 'https://aistudio.google.com/apikey'},
  {id: 'xai', title: 'Grok', vendor: 'xAI', keyUrl: 'https://console.x.ai'},
  {id: 'openrouter', title: 'OpenRouter', vendor: 'OpenRouter', keyUrl: 'https://openrouter.ai/settings/keys', manyModels: true}
];
