// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@lib/rootScope', () => ({default: {
  myId: 1,
  managers: {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {}
}}));

import {resolveAddressRecipient} from '@components/wallet/recipient';
import {TON_EXAMPLE_BOUNCEABLE, TON_EXAMPLE_RAW} from '@/tests/helpers/tonAddresses';

const KEY = new Uint8Array(32).fill(7);

function resolve(owner: object | undefined) {
  const engine = {
    parseTonAddress: async() => ({raw: TON_EXAMPLE_RAW, format: {kind: 'userFriendly', testnet: false, bounceable: true}}),
    convertTonAddress: async(address: string) => address
  };
  const store = {
    session: {getEngine: async() => engine},
    managers: {appWalletManager: {getAddressOwner: async() => owner}}
  };
  return resolveAddressRecipient(store as any, TON_EXAMPLE_BOUNCEABLE);
}

describe('the key of an address to send to', () => {
  it('is the server\'s even when it names no user, and the address keeps its bounce flag', async() => {
    const recipient = await resolve({_: 'walletUserAddress', address: TON_EXAMPLE_RAW, public_key: KEY});
    expect(recipient).toMatchObject({publicKey: KEY, bounce: true});
    expect(recipient.userId).toBeUndefined();
  });

  it('comes with the user the server names', async() => {
    const recipient = await resolve({_: 'walletUserAddress', user_id: 7, address: TON_EXAMPLE_RAW, public_key: KEY});
    expect(recipient).toMatchObject({userId: 7, publicKey: KEY, bounce: false});
  });

  it('is unknown for an address the server does not know', async() => {
    const recipient = await resolve(undefined);
    expect(recipient.publicKey).toBeUndefined();
    expect(recipient.bounce).toBe(true);
  });
});
