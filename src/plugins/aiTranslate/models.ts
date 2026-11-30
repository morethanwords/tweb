export type OpenRouterModel = {
  id: string;
  name: string;
  description?: string;
  pricing: {
    prompt: string;
    completion: string;
  };
  architecture?: {
    modality: string;
    tokenizer: string;
    instruct_type: string | null;
  };
  top_provider: {
    max_completion_tokens: number | null;
    is_moderated: boolean;
  };
  per_request_limits: {
    type: string;
    key: string;
    value: string;
  } | null;
};

let cachedModels: OpenRouterModel[] | null = null;

export async function fetchModels(apiKey: string): Promise<OpenRouterModel[]> {
  if(cachedModels) return cachedModels;

  const response = await fetch('https://openrouter.ai/api/v1/models', {
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    }
  });

  if(!response.ok) {
    throw new Error('Failed to fetch models');
  }

  const data = await response.json();
  cachedModels = data.data as OpenRouterModel[];
  // Cache for 5 minutes
  setTimeout(() => { cachedModels = null; }, 5 * 60 * 1000);
  return cachedModels;
}

export function clearModelCache() {
  cachedModels = null;
}
