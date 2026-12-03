/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * a chat's comment opened as the tab switches to another account: the wallet's state asked for by the account it
// * started on is dropped by the switch (the session's managers answer MIDDLEWARE), which is no failure to tell of -
// * nothing comes back, no alert; a real failure still comes back as one

import {beforeEach, describe, expect, test, vi} from 'vitest';
import type {Message} from '@layer';

const state = vi.hoisted(() => ({
  leaving: false,
  session: {accountNumber: 1, ended: false},
  getStatus: (() => Promise.resolve()) as (force?: boolean) => Promise<unknown>,
  get: undefined as ReturnType<typeof vi.fn<(...args: any[]) => unknown>>
}));

vi.mock('@lib/rootScope', () => ({default: {myId: {toUserId: () => 1}, managers: {}}}));
vi.mock('@lib/richTextProcessor/wrapRichText', () => ({default: () => document.createDocumentFragment()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: () => ({appWalletManager: {getStatus: (force?: boolean) => state.getStatus(force)}})
}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({
  getAccountSession: () => state.session,
  isSessionLeaving: () => state.leaving
}));
vi.mock('@lib/wallet/walletSession', () => ({
  default: {get: (...args: any[]) => state.get(...args)},
  warmWalletEngine: () => () => {}
}));
vi.mock('@components/wallet/vaultPrompts', () => ({default: () => ({})}));

import {decryptTransferComment, isTransferCommentSighted, prepareTransferCommentInSight} from '@components/wallet/transferComment';

const message = {
  _: 'messageService',
  action: {_: 'messageActionGramTransfer', pFlags: {comment_encrypted: true}, comment: 'AAAA', peer_address: 'UQA'}
} as any as Message.messageService;

describe('decryptTransferComment', () => {
  beforeEach(() => {
    state.leaving = false;
    state.get = vi.fn<(...args: any[]) => unknown>();
  });

  test('the wallet\'s state dropped by a switch to another account: nothing comes back, nothing is asked further', async() => {
    state.getStatus = () => {
      // * the switch happened while the answer was on its way
      state.leaving = true;
      return Promise.reject({type: 'MIDDLEWARE'});
    };

    await expect(decryptTransferComment(message, false)).resolves.toBeUndefined();
    expect(state.get).not.toHaveBeenCalled();
  });

  test('a real failure of the same account still comes back as one', async() => {
    const error = {type: 'WALLET_NOT_READY'};
    state.getStatus = () => Promise.reject(error);
    await expect(decryptTransferComment(message, false)).rejects.toBe(error);
  });

  test('a lookup that failed a moment ago (one ahead of the press) is asked again: the key is not taken for missing', async() => {
    const ready = {presence: 'ready', state: {address: 'UQA'}};
    const getStatus = vi.fn((force?: boolean) => Promise.resolve(force ? ready : {presence: 'error'}));
    state.getStatus = getStatus;
    const decryptComment = vi.fn(() => Promise.resolve('Thanks!'));
    state.get.mockReturnValue({getDeviceMode: () => Promise.resolve('full'), decryptComment, ui: {}});

    await expect(decryptTransferComment(message, false)).resolves.toBe('Thanks!');
    expect(getStatus).toHaveBeenLastCalledWith(true);
    expect(decryptComment).toHaveBeenCalledWith(ready, expect.anything(), 'UQA');
  });

  test('a switch to another account while it is asked again: nothing comes back, nothing is asked further', async() => {
    state.getStatus = (force) => {
      if(!force) return Promise.resolve({presence: 'error'});
      state.leaving = true;
      return Promise.reject({type: 'MIDDLEWARE'});
    };

    await expect(decryptTransferComment(message, false)).resolves.toBeUndefined();
    expect(state.get).not.toHaveBeenCalled();
  });
});

describe('prepareTransferCommentInSight', () => {
  test('once in an account\'s session; another account the tab switches to gets a sighting of its own', async() => {
    const getStatus = vi.fn(() => Promise.resolve({presence: 'unknown'}));
    state.getStatus = getStatus;
    state.leaving = false;
    state.get = vi.fn<(...args: any[]) => unknown>(() => ({holdsSettledKey: () => Promise.resolve(false)}));

    prepareTransferCommentInSight();
    expect(isTransferCommentSighted()).toBe(true);
    prepareTransferCommentInSight();
    await vi.waitFor(() => expect(getStatus).toHaveBeenCalledTimes(1));

    // * switched in place to another account
    state.session = {accountNumber: 2, ended: false};
    expect(isTransferCommentSighted()).toBe(false);
    prepareTransferCommentInSight();
    await vi.waitFor(() => expect(getStatus).toHaveBeenCalledTimes(2));
  });
});
