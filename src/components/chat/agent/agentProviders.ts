import type {AgentProviderId} from '@components/chat/agent/agentOptions';

/**
 * The AI providers an agent runs on, as the iOS build's demo source lists them (`AgentConnectDemoSource`): the
 * server's catalog (`agent.getProviders`) is not on this client's layer yet. The names are brands, never translated.
 */
export type AgentProvider = {
  id: AgentProviderId,
  /** What the user knows it by: "Claude" */
  title: string,
  /** Who makes it: "Anthropic". The key field asks for a key of theirs */
  vendor: string,
  /** The page of the vendor's console where a key is made */
  keyUrl: string,
  /** It sells other makers' models (OpenRouter): its rows say so instead of naming itself twice */
  manyModels?: boolean
};

export const AGENT_PROVIDERS: AgentProvider[] = [
  {id: 'anthropic', title: 'Claude', vendor: 'Anthropic', keyUrl: 'https://console.anthropic.com/settings/keys'},
  {id: 'openai', title: 'ChatGPT', vendor: 'OpenAI', keyUrl: 'https://platform.openai.com/api-keys'},
  {id: 'google', title: 'Gemini', vendor: 'Google', keyUrl: 'https://aistudio.google.com/apikey'},
  {id: 'xai', title: 'Grok', vendor: 'xAI', keyUrl: 'https://console.x.ai'},
  {id: 'openrouter', title: 'OpenRouter', vendor: 'OpenRouter', keyUrl: 'https://openrouter.ai/settings/keys', manyModels: true}
];
