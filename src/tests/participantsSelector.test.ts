// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  callFirstRender: true,
  hasOwner: false,
  options: undefined as any
}));

vi.mock('@components/appSelectPeers', async() => {
  const {getOwner} = await import('solid-js');

  return {
    default: class {
      constructor(options: {onFirstRender: () => void}) {
        mocks.hasOwner = !!getOwner();
        mocks.options = options;
        if(mocks.callFirstRender) {
          options.onFirstRender();
        }
      }
    }
  };
});

import {createSelectorForParticipants, createSelectorForTab} from '@components/sidebarRight/tabs/participantsSelector';

describe('participants selector', () => {
  it('owns computations created by the selector', async() => {
    mocks.callFirstRender = true;
    let cleanup!: VoidFunction;
    const result = createSelectorForTab({
      appendTo: document.body,
      managers: {},
      middleware: {
        onClean: (callback: VoidFunction) => cleanup = callback
      }
    } as any);

    await result.loadPromise;

    expect(mocks.hasOwner).toBe(true);
    expect(cleanup).toBeTypeOf('function');
    cleanup();
  });

  it('settles loading when its middleware is cleaned before first render', async() => {
    mocks.callFirstRender = false;
    let cleanup!: VoidFunction;
    const result = createSelectorForTab({
      appendTo: document.body,
      managers: {},
      middleware: {
        onClean: (callback: VoidFunction) => cleanup = callback
      }
    } as any);

    cleanup();

    await expect(result.loadPromise).resolves.toBeUndefined();
  });

  it('says of yourself what it says of the others: online, not a chat to save to', () => {
    createSelectorForParticipants({appendTo: document.body, managers: {}, middleware: {onClean: () => {}}} as any);
    expect(mocks.options).toMatchObject({peerType: ['channelParticipants'], selfPresence: 'Online'});
  });
});
