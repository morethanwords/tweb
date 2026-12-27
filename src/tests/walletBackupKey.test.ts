// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';

const showWalletError = vi.hoisted(() => vi.fn(async() => {}));
vi.mock('@components/wallet/alerts', async(importOriginal) => ({...await importOriginal<object>(), showWalletError}));

import {ensureWalletKey} from '@components/wallet/send';
import type {WalletStore} from '@components/wallet/store';

// * the alerts ask for a sticker
vi.stubGlobal('fetch', async() => new Response('', {status: 404}));

describe('a key brought from Telegram\'s backup', () => {
  const restore = (error: object) => ensureWalletKey({
    status: () => ({presence: 'ready', date: 0}),
    isOpen: () => true,
    refreshParked: async() => ({wallets: []}),
    session: {
      getDeviceMode: async() => 'restorable',
      fetchPhraseFromBackup: async() => ['word'],
      restoreFromWords: () => Promise.reject(error)
    }
  } as any as WalletStore);

  it('that is older than the wallet\'s key is said to be so once, and leads to typing the words', async() => {
    await expect(restore({type: 'WALLET_PHRASE_OUTDATED'})).rejects.toMatchObject({type: 'WALLET_KEY_MISSING', handled: true});
    expect(showWalletError).toHaveBeenCalledTimes(1);
  });

  it('keeps any other refusal as it is', async() => {
    showWalletError.mockClear();
    const error = {type: 'WALLET_PHRASE_OTHER_WALLET'};
    await expect(restore(error)).rejects.toBe(error);
    expect(showWalletError).not.toHaveBeenCalled();
  });
});
