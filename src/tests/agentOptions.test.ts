import '@helpers/peerIdPolyfill';
import {describe, expect, test} from 'vitest';
import {agentNeedsKey, connectAgentProvider, getAgentProviders, getAgentSelection, setAgentSelection, AGENT_MODELS} from '@components/chat/agent/agentOptions';

const PEER = 8597026276 as PeerId;

describe('agent options', () => {
  test('are kept per account: what is written for one is not read by another', () => {
    connectAgentProvider(PEER, 1, 'openai');
    setAgentSelection(PEER, 1, {model: AGENT_MODELS[3]});

    expect(getAgentProviders(PEER, 1)).toEqual(['openai']);
    expect(agentNeedsKey(PEER, 1)).toBe(false);
    expect(getAgentSelection(PEER, 1).model.id).toBe(AGENT_MODELS[3].id);

    expect(getAgentProviders(PEER, 2)).toEqual([]);
    expect(agentNeedsKey(PEER, 2)).toBe(true);
    expect(getAgentSelection(PEER, 2).model.id).toBe(AGENT_MODELS[1].id);
  });
});
