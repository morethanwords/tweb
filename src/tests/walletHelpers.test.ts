// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {walletFunds as funds} from '@/tests/helpers/walletFunds';
import {describe, expect, it, test, vi} from 'vitest';

vi.mock('@lib/rootScope', () => ({default: {
  myId: 1,
  managers: {appWalletManager: {getAddressOwner: async(): Promise<undefined> => undefined}},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {}
}}));

import {absNanos, compareNanos, formatFiat, formatGrams, formatGramsBalance, groupAddress, isCryptoTopUp, isNegativeNanos, shortAddress, splitGrams, splitGramsBalance, walletProviderName} from '@components/wallet/format';
import {classifyRecipientInput, resolveSendRequest, resolveTransferLink} from '@components/wallet/recipient';
import {encryptedCommentFeeBody, isValidCommentPayloadSize, serverCommentBody} from '@lib/wallet/commentBody';
import {parseToncenterUrl} from '@lib/wallet/engineHost';
import base64ToBytes from '@helpers/string/base64ToBytes';
import {COMMENT_MAX_BYTES, COMMENT_WARN_BYTES, commentBytes, commentBytesLeft, getDeliveredNanos, getWalletErrorLangKey} from '@components/wallet/send';
import {findSettledTransfer} from '@components/wallet/settledTransfer';
import {getWalletCurrencyHints, sortWalletCurrencies} from '@components/wallet/currencyOrder';
import {GemPull} from '@components/wallet/visual/gem/pull';
import {formatTonAddress, parseTonAddress, toFriendlyTonAddress} from '@lib/wallet/tonAddress';
import {formatNanoton, parseNanotonFromDecimal} from '@helpers/paymentsWrapCurrencyAmount';
import {
  PHRASE_SEED_LENGTH,
  combineShares,
  decryptShare,
  encryptShare,
  generateShareKeyPair,
  parseDecryptedKeyPart,
  seedFromWords,
  splitSeed,
  wordsFromSeed
} from '@lib/wallet/phraseShares';
import {AmountEntry, parseTypedAmount} from '@components/wallet/visual/amount/entry';
import {fiatToNanos, nanosToFiat} from '@components/wallet/fiatAmount';
import {parseWalletAddressFunds, parseWalletSigningKey} from '@lib/wallet/addressFunds';
import type {WalletNftItem, WalletTransaction} from '@layer';
import type {WalletPendingTransfer} from '@lib/wallet/historyCache';
import {
  TON_EXAMPLE_BOUNCEABLE as BOUNCEABLE,
  TON_EXAMPLE_NON_BOUNCEABLE as NON_BOUNCEABLE,
  TON_EXAMPLE_RAW as RAW
} from '@/tests/helpers/tonAddresses';

const ADDRESS = 'UQA8RRt6mUoTcShtSDlxDvF1SX6Femu9dMCB-ZTK3uQ-aU_k';
const SEND_LINK_ADDRESS = 'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG';

describe('wallet amounts', () => {
  it('writes Grams with up to nine decimals and no trailing zeros', () => {
    expect(formatGrams('1000000000')).toBe('1');
    expect(formatGrams('1500000000')).toBe('1.5');
    expect(formatGrams('1720580000000')).toBe('1,720.58');
    expect(formatGrams('1')).toBe('0.000000001');
  });

  it('splits a balance into the whole part and two decimals, like the card', () => {
    expect(splitGrams('1720580000000')).toEqual({whole: '1,720', fraction: '.58'});
    expect(splitGrams('1000000000')).toEqual({whole: '1', fraction: '.00'});
    expect(splitGrams('2459999999')).toEqual({whole: '2', fraction: '.45'});
    expect(splitGrams('0')).toEqual({whole: '0', fraction: '.00'});
    expect(splitGrams('12345678900000000')).toEqual({whole: '12,345,678', fraction: '.90'});
    expect(splitGrams('2999000000')).toEqual({whole: '2', fraction: '.99'});
    expect(splitGrams('999999999')).toEqual({whole: '0', fraction: '.99'});
    expect(splitGrams('98765432109879999999')).toEqual({whole: '98,765,432,109', fraction: '.87'});
  });

  it('shows a balance in cents, but one below a cent as it is, never as none', () => {
    expect(formatGramsBalance('1720589999999')).toBe('1,720.58');
    expect(formatGramsBalance('1000000000')).toBe('1.00');
    expect(formatGramsBalance('0')).toBe('0.00');
    expect(formatGramsBalance('5000000')).toBe('0.005');
    expect(formatGramsBalance('1')).toBe('0.000000001');
  });

  it('writes a balance in two parts the same way, for a card\'s face', () => {
    expect(splitGramsBalance('1720589999999')).toEqual({whole: '1,720', fraction: '.58'});
    expect(splitGramsBalance('0')).toEqual({whole: '0', fraction: '.00'});
    expect(splitGramsBalance('5000000')).toEqual({whole: '0', fraction: '.005'});
  });

  it('compares and takes the magnitude of big amounts exactly', () => {
    expect(absNanos('-15460000000')).toBe('15460000000');
    expect(isNegativeNanos('-1')).toBe(true);
    expect(compareNanos('99999999999999999999', '100000000000000000000')).toBe(-1);
  });
});

describe('Gram amount formatting', () => {
  test.each([
    ['123456789', 3, '0.123'],
    ['123556789', 3, '0.124'],
    ['1005000', 3, '0.001'],
    ['500000', 3, '0.001'],
    ['550000000', 1, '0.6'],
    ['995000000', 0, '1'],
    ['950000000', 1, '1'],
    ['995000000', 2, '1'],
    ['999500000', 3, '1'],
    ['-1005000', 3, '-0.001'],
    ['-1', 2, '0'],
    ['-1', 9, '-0.000000001'],
    ['9223372036854775807', 9, '9,223,372,036.854775807']
  ])('formats %s nanograms with %s decimals', (amount, decimals, expected) => {
    expect(formatNanoton(amount, decimals)).toBe(expected);
  });

  test.each([
    ['0.000000001', '1'],
    ['-0.000000001', '-1'],
    ['-1.25', '-1250000000'],
    ['1.25', '1250000000'],
    ['9223372036.854775807', '9223372036854775807'],
    ['-9223372036.854775808', '-9223372036854775808']
  ])('parses signed decimal %s exactly', (decimal, expected) => {
    expect(parseNanotonFromDecimal(decimal).toString()).toBe(expected);
  });

  test.each(['1', '-1', '999999999', '-999999999', '9223372036854775807', '-9223372036854775808'])('round trips %s nanograms', (amount) => {
    expect(parseNanotonFromDecimal(formatNanoton(amount, 9, false)).toString()).toBe(amount);
  });
});

describe('a pasted amount', () => {
  it('takes the last of a comma and a point as the point, the rest as grouping', () => {
    expect(parseTypedAmount('1,234.56')).toBe('1234.56');
    expect(parseTypedAmount('1.234,56')).toBe('1234.56');
    expect(parseTypedAmount('1,234,567.891')).toBe('1234567.891');
    expect(parseTypedAmount('1.234.567,89')).toBe('1234567.89');
    expect(parseTypedAmount('1,23,456.78')).toBe('123456.78');
  });

  it('drops spaces, the non-breaking ones too', () => {
    expect(parseTypedAmount(' 12.5 ')).toBe('12.5');
    expect(parseTypedAmount('1 234,56')).toBe('1234.56');
    expect(parseTypedAmount('1\u00a0234.5')).toBe('1234.5');
    expect(parseTypedAmount('1\u202f234\u202f567')).toBe('1234567');
  });

  it('reads several of one separator as grouping and a single one as the point', () => {
    expect(parseTypedAmount('1,234,567')).toBe('1234567');
    expect(parseTypedAmount('1.234.567')).toBe('1234567');
    expect(parseTypedAmount('12,5')).toBe('12.5');
    expect(parseTypedAmount('0,123')).toBe('0.123');
    expect(parseTypedAmount('1234,567')).toBe('1234.567');
    expect(parseTypedAmount('1.234')).toBe('1.234');
    expect(parseTypedAmount('.5')).toBe('.5');
    expect(parseTypedAmount('5.')).toBe('5.');
    expect(parseTypedAmount('15')).toBe('15');
  });

  it('refuses a single comma before three digits: a thousand or one and a bit', () => {
    expect(parseTypedAmount('1,234')).toBeNull();
    expect(parseTypedAmount('12,500')).toBeNull();
    expect(parseTypedAmount('999,000')).toBeNull();
  });

  it('refuses what is no number', () => {
    for(const text of ['', '  ', ',.', '..', '-5', '+5', '$12', '12 GRAM', '1e5', 'abc', '١٢', '1,2.3.4', '1.234,5,6']) {
      expect(parseTypedAmount(text)).toBeNull();
    }
  });

  it('refuses groups of other sizes than digits are grouped in', () => {
    expect(parseTypedAmount('1,2,3')).toBeNull();
    expect(parseTypedAmount('12.34.56')).toBeNull();
    expect(parseTypedAmount('1,,234')).toBeNull();
    expect(parseTypedAmount('1234,567,890')).toBeNull();
    expect(parseTypedAmount('1.2.3,4')).toBeNull();
  });
});

describe('a pasted amount, typed', () => {
  const typed = (entry: AmountEntry, text: string) => {
    const next = entry.typed(parseTypedAmount(text)!);
    return next && next.decimal;
  };

  it('replaces a zero and follows what was typed before it', () => {
    expect(typed(new AmountEntry('0', null, 9), '1,234.56')).toBe('1234.56');
    expect(typed(new AmountEntry('5', null, 9), '12')).toBe('512.0');
    expect(typed(new AmountEntry('0', null, 9), '0.5')).toBe('0.5');
  });

  it('is refused whole when a part does not fit: an amount is never cut to another one', () => {
    expect(typed(new AmountEntry('0', null, 9), '1.1234567891')).toBeNull();
    expect(typed(new AmountEntry('0', null, 2), '12.345')).toBeNull();
    expect(typed(new AmountEntry('0', null, 9), '1,234,567,890')).toBeNull();
    expect(typed(new AmountEntry('1', '5', 9), '2.3')).toBeNull();
    const entry = new AmountEntry('7', null, 2);
    expect(entry.typed('1.234')).toBeNull();
    expect(entry.decimal).toBe('7.0');
  });

  it('takes nine decimals in Grams and two in fiat', () => {
    expect(typed(new AmountEntry('0', null, 9), '0.123456789')).toBe('0.123456789');
    expect(typed(new AmountEntry('0', null, 2), '1.234,56')).toBe('1234.56');
  });
});

describe('fiat typed into the send screen', () => {
  it('goes in whole hundredths of a Gram, rounded half up', () => {
    expect(fiatToNanos('3.09', 2.12)).toBe('1460000000');
    expect(fiatToNanos('100.00', 2.1234567891234)).toBe('47090000000');
    expect(fiatToNanos('10', 2)).toBe('5000000000');
  });

  it('divides exactly where a float would land just under the half', () => {
    expect(fiatToNanos('2.01', 2)).toBe('1010000000');
    expect(fiatToNanos('0.3', 0.1)).toBe('3000000000');
  });

  it('reads a rate JavaScript writes with an exponent', () => {
    expect(fiatToNanos('0.0000003', 1.5e-7)).toBe('2000000000');
    expect(fiatToNanos('3000000000000000000000', 1e21)).toBe('3000000000');
  });

  it('is nothing without an amount or a rate', () => {
    expect(fiatToNanos('0.0', 2.12)).toBe('0');
    expect(fiatToNanos('', 2.12)).toBe('0');
    expect(fiatToNanos('1,5', 2.12)).toBe('0');
    expect(fiatToNanos('5', 0)).toBe('0');
    expect(fiatToNanos('5', NaN)).toBe('0');
    expect(fiatToNanos('5', Infinity)).toBe('0');
    expect(fiatToNanos('5', -2)).toBe('0');
  });

  it('is an amount the button writes in full with two decimals', () => {
    for(const fiat of ['0.01', '0.37', '1.99', '12.34', '99.99', '1234.56', '0.07']) {
      for(const rate of [2.12, 1.87, 172.4, 0.0003, 3.3333333]) {
        const nanos = fiatToNanos(fiat, rate);
        expect(nanos.endsWith('0000000') || nanos === '0').toBe(true);
        expect(formatNanoton(nanos, 9, false)).toBe(formatNanoton(nanos, 2, false));
      }
    }
  });
});

describe('Grams shown in fiat', () => {
  it('has the currency\'s decimals, rounded half up', () => {
    expect(nanosToFiat('1460000000', 2.12, 2)).toBe('3.10');
    expect(nanosToFiat('1000000000', 172.4, 2)).toBe('172.40');
    expect(nanosToFiat('1000000000', 172.4, 0)).toBe('172');
    expect(nanosToFiat('1000000000', 0.3, 3)).toBe('0.300');
    expect(nanosToFiat('1', 2.12, 2)).toBe('0.00');
    expect(nanosToFiat('1005000000', 1, 2)).toBe('1.01');
  });

  it('rounds a minimum up, so that it is not under itself once typed back', () => {
    expect(nanosToFiat('100000000', 2.12, 2, 'up')).toBe('0.22');
    expect(nanosToFiat('100000000', 2.12, 2, 'halfUp')).toBe('0.21');
    expect(nanosToFiat('100000000', 2.12, 2, 'down')).toBe('0.21');
    for(const rate of [2.12, 3.33, 1.87, 0.37, 172.4]) {
      const fiat = nanosToFiat('100000000', rate, 2, 'up');
      expect(+fiatToNanos(fiat, rate)).toBeGreaterThanOrEqual(100000000);
    }
  });

  it('is nothing at no rate', () => {
    expect(nanosToFiat('1000000000', 0, 2)).toBe('0.00');
    expect(nanosToFiat('1000000000', NaN, 0)).toBe('0');
  });
});

describe('fiat written next to an amount', () => {
  it('says what the amount screen says: the same exact decimals', () => {
    expect(formatFiat('1005000000', 1, 'USD')).toBe('$1.01');
    expect(formatFiat('1460000000', 2.12, 'USD')).toBe('$3.10');
    expect(formatFiat('1000000000', 172.4, 'JPY')).toBe('¥172');
    expect(formatFiat('1000000000', 2.5, 'EUR')).toBe('2,50 €');
    for(const nanos of ['1005000000', '2015000000', '4255000000', '123456789012', '1']) {
      for(const rate of [1, 2.12, 3.3333333, 0.3]) {
        expect(formatFiat(nanos, rate, 'USD')).toBe('$' + Number(nanosToFiat(nanos, rate, 2)).toLocaleString('en-US', {minimumFractionDigits: 2}));
      }
    }
  });

  it('writes a fee with more decimals than the currency has, exactly too', () => {
    expect(formatFiat('2900000', 2, 'USD', 4)).toBe('$0.0058');
    expect(formatFiat('150000', 1, 'USD', 4)).toBe('$0.0002');
    expect(formatFiat('350000', 1, 'USD', 4)).toBe('$0.0004');
  });

  it('keeps the sign and says nothing worth at no rate', () => {
    expect(formatFiat('-1005000000', 1, 'USD')).toBe('-$1.01');
    expect(formatFiat('1000000000', 0, 'USD')).toBe('$0.00');
  });
});

describe('wallet addresses', () => {
  it('groups an address by four, a given number of groups to a line', () => {
    expect(groupAddress(ADDRESS, 6)).toEqual([
      'UQA8 RRt6 mUoT cSht SDlx DvF1',
      'SX6F emu9 dMCB -ZTK 3uQ- aU_k'
    ]);
  });

  it('shortens an address to its ends', () => {
    expect(shortAddress(ADDRESS)).toBe('UQA8…aU_k');
  });

  test('parses a friendly address and checks its checksum', () => {
    const parts = parseTonAddress(BOUNCEABLE)!;
    expect(parts.bounceable).toBe(true);
    expect(parts.testnet).toBe(false);
    expect(parts.workchain).toBe(0);
    expect(formatTonAddress(parts)).toBe(BOUNCEABLE);
  });

  test('turns any form into the non-bounceable one', () => {
    expect(toFriendlyTonAddress(BOUNCEABLE)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(NON_BOUNCEABLE)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(RAW)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(NON_BOUNCEABLE, true)).toBe(BOUNCEABLE);
  });

  test('refuses what is not an address', () => {
    expect(parseTonAddress('EQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPrHG')).toBeUndefined();
    expect(parseTonAddress('wallet.ton')).toBeUndefined();
    expect(parseTonAddress('')).toBeUndefined();
    expect(toFriendlyTonAddress(undefined)).toBeUndefined();
  });
});

describe('recipient field', () => {
  it('tells a link, an address, a .ton name and a search apart', () => {
    expect(classifyRecipientInput('ton://transfer/' + ADDRESS + '?amount=1').kind).toBe('link');
    expect(classifyRecipientInput(' ' + ADDRESS + ' ').kind).toBe('address');
    expect(classifyRecipientInput('0:' + 'a'.repeat(64)).kind).toBe('address');
    expect(classifyRecipientInput('Foundation.TON')).toEqual({kind: 'domain', value: 'foundation.ton'});
    expect(classifyRecipientInput('alice.t.me')).toEqual({kind: 'domain', value: 'alice.t.me'});
    expect(classifyRecipientInput('Alice_Bob.t.me')).toEqual({kind: 'domain', value: 'alice_bob.t.me'});
    expect(classifyRecipientInput('a.b.ton')).toEqual({kind: 'domain', value: 'a.b.ton'});
    expect(classifyRecipientInput('.ton').kind).toBe('search');
    expect(classifyRecipientInput('t.me').kind).toBe('search');
    expect(classifyRecipientInput('alice').kind).toBe('search');
    expect(classifyRecipientInput('@alice').kind).toBe('search');
  });

  it('counts a comment in UTF-8 bytes', () => {
    expect(commentBytes('abc')).toBe(3);
    expect(commentBytes('☕️')).toBe(6);
  });
});

describe('a transfer\'s comment', () => {
  it('has 960 bytes, counted in UTF-8', () => {
    expect(COMMENT_MAX_BYTES).toBe(960);
    expect(commentBytesLeft('')).toBe(960);
    expect(commentBytesLeft('a'.repeat(960))).toBe(0);
    expect(commentBytesLeft('a'.repeat(961))).toBe(-1);
    expect(commentBytesLeft('я'.repeat(480))).toBe(0);
    expect(commentBytesLeft('я'.repeat(481))).toBe(-2);
    expect(commentBytesLeft('😀'.repeat(241))).toBe(-4);
  });

  it('is counted without the blank around it, as it is sent', () => {
    expect(commentBytesLeft('  ' + 'a'.repeat(960) + '\n\n')).toBe(0);
  });

  it('starts counting down near the end only', () => {
    expect(COMMENT_WARN_BYTES).toBeLessThan(COMMENT_MAX_BYTES / 10);
  });
});

describe('send', () => {
  it('delivers the whole balance less its fee, anything else as it is', () => {
    expect(getDeliveredNanos({nanograms: '1720580000000', sendAll: true, fee: '2749650'})).toBe('1720577250350');
    expect(getDeliveredNanos({nanograms: '1000', sendAll: true, fee: '2000'})).toBe('0');
    expect(getDeliveredNanos({nanograms: '1720580000000', sendAll: true})).toBe('1720580000000');
    expect(getDeliveredNanos({nanograms: '5000000000', fee: '2749650'})).toBe('5000000000');
  });

  it('says what went wrong with a comment in iOS\'s words', () => {
    expect(getWalletErrorLangKey({type: 'WALLET_PUBLIC_COMMENT_TOO_LONG'})).toBe('Wallet.Transfer.PublicCommentTooLongText');
    expect(getWalletErrorLangKey({type: 'WALLET_COMMENT_TOO_LONG'})).toBe('Wallet.Transfer.CommentTooLongText');
    expect(getWalletErrorLangKey(new Error('the encrypted comment exceeds 960 UTF-8 bytes'))).toBe('Wallet.Transfer.CommentTooLongText');
    expect(getWalletErrorLangKey(new Error('encrypted comment is unavailable: no public key'))).toBe('Wallet.Transfer.CommentEncryptionUnavailable');
    expect(getWalletErrorLangKey(new Error('the peer Ed25519 public key is invalid'))).toBe('Wallet.Transfer.CommentEncryptionErrorText');
    expect(getWalletErrorLangKey(new Error('insufficient wallet balance'))).toBe('Wallet.Error.Insufficient');
  });

  it('tells a collectible the wallet no longer holds from a provider that did not answer', () => {
    expect(getWalletErrorLangKey(new Error('NFT transfer is unavailable: expected exactly one NFT item, provider returned 0'))).toBe('Wallet.Collectible.NotOwned');
    expect(getWalletErrorLangKey(new Error('NFT transfer is unavailable: failed to load fresh NFT state: MTP: TIMEOUT'))).toBe('Wallet.Error.Generic');
    expect(getWalletErrorLangKey(new Error('NFT transfer emulation was rejected: bounced'))).toBe('Wallet.Error.SendFailed');
    expect(getWalletErrorLangKey({type: 'WALLET_NFT_OWN_WALLET'})).toBe('Wallet.Collectible.OwnWallet');
  });

  it('never invites another try while a transfer\'s outcome is not known', () => {
    expect(getWalletErrorLangKey(new Error('submission outcome is unknown: MTP: INTERNAL'))).toBe('Wallet.Error.InProgress');
    expect(getWalletErrorLangKey(new Error('the previous submission outcome is unresolved'))).toBe('Wallet.Error.InProgress');
  });
});

describe('send links', () => {
  const engine = {
    parseTonAddress: async() => ({raw: '0:' + 'ab'.repeat(32), format: {kind: 'userFriendly', testnet: false, bounceable: false}}),
    convertTonAddress: async() => SEND_LINK_ADDRESS,
    parseTonTransferLink: async(link: string) => {
      const search = new URL(link).searchParams;
      return {
        recipient: SEND_LINK_ADDRESS,
        asset: {kind: 'gram'},
        amount: '1500000000',
        payload: search.has('bin') ? {kind: 'boc', boc: search.get('bin')} : {kind: 'text', text: search.get('text')},
        expiration: search.has('exp') ? {kind: 'exact', unixTimestamp: BigInt(search.get('exp')!)} : {kind: 'engineDefault'}
      };
    }
  };
  const store = {session: {getEngine: async() => engine}} as any;

  it('takes whole Grams with up to 9 decimals, and refuses any other amount', async() => {
    expect((await resolveSendRequest(store, {to: SEND_LINK_ADDRESS, amount: '2.5'})).nanograms).toBe('2500000000');
    expect((await resolveSendRequest(store, {to: SEND_LINK_ADDRESS, amount: '0.000000001'})).nanograms).toBe('1');
    expect((await resolveSendRequest(store, {to: SEND_LINK_ADDRESS})).nanograms).toBeUndefined();
    for(const amount of ['0', '0.0', '1.0000000001', '-1', '1e9', '', '1,5']) {
      await expect(resolveSendRequest(store, {to: SEND_LINK_ADDRESS, amount})).rejects.toMatchObject({type: 'WALLET_LINK_INVALID'});
    }
  });

  it('leaves a link\'s comment public unless the link asks for it to be private', async() => {
    expect(await resolveSendRequest(store, {to: SEND_LINK_ADDRESS, comment: 'deposit 42'})).toMatchObject({comment: 'deposit 42', publicComment: true});
    expect(await resolveSendRequest(store, {to: SEND_LINK_ADDRESS, comment: 'hi', encrypted: true})).toMatchObject({comment: 'hi', publicComment: false});
    expect(await resolveTransferLink(store, 'ton://transfer/' + SEND_LINK_ADDRESS + '?text=memo')).toMatchObject({comment: 'memo', publicComment: true});
    expect((await resolveSendRequest(store, {to: SEND_LINK_ADDRESS})).publicComment).toBeUndefined();
  });

  it('asks the server whose a name is now, whoever it is known to be', async() => {
    const resolveUserByUsername = vi.fn().mockResolvedValue({_: 'user', id: 20, pFlags: {}});
    const getUserAddress = vi.fn().mockResolvedValue({address: SEND_LINK_ADDRESS});
    const named = {
      session: {friendlyAddress: async(address: string) => address},
      managers: {
        appUsersManager: {resolveUserByUsername, isRegularUser: async() => true},
        appWalletManager: {getUserAddress}
      }
    } as any;

    expect((await resolveSendRequest(named, {to: '@shop'})).recipient.userId).toBe(20);
    expect(resolveUserByUsername).toHaveBeenCalledExactlyOnceWith('shop', true);
  });

  it('cuts a long comment to what a transfer carries, never inside a character', async() => {
    const {comment} = await resolveSendRequest(store, {to: SEND_LINK_ADDRESS, comment: 'a' + '💎'.repeat(300)});
    expect(new TextEncoder().encode(comment).length).toBe(957);
    expect(comment!.endsWith('💎')).toBe(true);
  });

  it('refuses a link with a message body of its own: no screen says what that body does', async() => {
    const link = `ton://transfer/${SEND_LINK_ADDRESS}?amount=100000000&bin=te6cc`;
    await expect(resolveTransferLink(store, link)).rejects.toMatchObject({type: 'WALLET_LINK_UNSUPPORTED'});
    await expect(resolveSendRequest(store, {tonLink: link})).rejects.toMatchObject({type: 'WALLET_LINK_UNSUPPORTED'});
    await expect(resolveSendRequest(store, {to: link})).rejects.toMatchObject({type: 'WALLET_LINK_UNSUPPORTED'});
  });

  it('keeps a link\'s deadline, and refuses a link that is past it', async() => {
    const later = Math.floor(Date.now() / 1000) + 600;
    expect(await resolveTransferLink(store, `ton://transfer/${SEND_LINK_ADDRESS}?exp=${later}`)).toMatchObject({expiresAt: later});
    await expect(resolveTransferLink(store, `ton://transfer/${SEND_LINK_ADDRESS}?exp=${later - 1200}`)).rejects.toMatchObject({type: 'WALLET_LINK_EXPIRED'});
    expect((await resolveTransferLink(store, `ton://transfer/${SEND_LINK_ADDRESS}?exp=18446744073709551615`)).expiresAt).toBeUndefined();
  });
});

describe('server comment body', () => {
  it('accepts only the sizes an encrypted comment can have', () => {
    expect(isValidCommentPayloadSize(64)).toBe(true);
    expect(isValidCommentPayloadSize(80)).toBe(true);
    expect(isValidCommentPayloadSize(70)).toBe(false);
    expect(isValidCommentPayloadSize(48)).toBe(false);
    expect(isValidCommentPayloadSize(1040)).toBe(false);
  });

  it('wraps the payload into one cell chain behind the encrypted-comment opcode', () => {
    const payload = new Uint8Array(64).map((_, i) => i + 1);
    const boc = base64ToBytes(serverCommentBody(payload)!);
    expect(Array.from(boc.slice(0, 9))).toEqual([0xb5, 0xee, 0x9c, 0x72, 0x01, 1, 2, 1, 0]);
    const total = boc[9];
    expect(boc[10]).toBe(0);
    expect(boc.length).toBe(11 + total);
    expect(boc[11]).toBe(1);
    expect(boc[12]).toBe(2 * 39);
    expect(Array.from(boc.slice(13, 17))).toEqual([0x21, 0x67, 0xda, 0x4b]);
    expect(Array.from(boc.slice(17, 17 + 35))).toEqual(Array.from(payload.slice(0, 35)));
    expect(boc[17 + 35]).toBe(1);
    const second = 17 + 35 + 1;
    expect(boc[second]).toBe(0);
    expect(boc[second + 1]).toBe(2 * 29);
    expect(Array.from(boc.slice(second + 2))).toEqual(Array.from(payload.slice(35)));
  });

  it('switches to two-byte offsets past 255 bytes', () => {
    const boc = base64ToBytes(serverCommentBody(new Uint8Array(400))!);
    expect(boc[5]).toBe(2);
  });

  it('prices a comment by a zero payload of the same size', () => {
    const short = base64ToBytes(encryptedCommentFeeBody('hi')!);
    const long = base64ToBytes(encryptedCommentFeeBody('x'.repeat(200))!);
    expect(long.length).toBeGreaterThan(short.length);
  });
});

describe('provider proxy and chain getters', () => {
  it('splits an engine URL into the endpoint and the query', () => {
    expect(parseToncenterUrl('https://toncenter.com/api/v3/addressBook?address=abc&x=1')).toEqual({
      endpoint: '/api/v3/addressBook',
      query: 'address=abc&x=1'
    });
    expect(parseToncenterUrl('https://toncenter.com/api/v2/jsonRPC')).toEqual({endpoint: '/api/v2/jsonRPC', query: ''});
  });

  it('refuses anything outside the provider API', () => {
    expect(parseToncenterUrl('https://evil.example/api/v2/jsonRPC')).toBeUndefined();
    expect(parseToncenterUrl('https://toncenter.com/other')).toBeUndefined();
    expect(parseToncenterUrl('https://toncenter.com/api/v2/%2e%2e/x')).toBeUndefined();
  });

  it('reads the key a wallet contract holds from the getter\'s answer', () => {
    const answer = (stack: any, exitCode = 0) => JSON.stringify({ok: true, result: {exit_code: exitCode, stack}});
    expect(parseWalletSigningKey(answer([['num', '0x' + 'ab'.repeat(32)]]))).toBe('ab'.repeat(32));
    expect(parseWalletSigningKey(answer([['num', '0x1f']]))).toBe('1f'.padStart(64, '0'));
    expect(parseWalletSigningKey(answer([['num', '0x1f']], -13))).toBeUndefined();
    expect(parseWalletSigningKey(answer([]))).toBeUndefined();
    expect(parseWalletSigningKey(answer([['num', '-0x1']]))).toBeUndefined();
    expect(parseWalletSigningKey(JSON.stringify({ok: false, error: 'x'}))).toBeUndefined();
    expect(parseWalletSigningKey('not json')).toBeUndefined();
  });

  it('reads the balance as the provider writes it, and whether a transaction ever touched it', () => {
    const answer = (result: any, ok = true) => JSON.stringify({ok, result});
    expect(parseWalletAddressFunds(answer({balance: '1500000000', last_transaction_id: {lt: '4100000000001'}}))).toEqual(funds('1500000000'));
    expect(parseWalletAddressFunds(answer({balance: 0, last_transaction_id: {lt: '0'}}))).toEqual(funds('0', true));
    expect(parseWalletAddressFunds(answer({balance: '007', last_transaction_id: {lt: 0}}))).toEqual(funds('7', true));
    expect(parseWalletAddressFunds(answer({balance: '0'}))).toEqual(funds('0'));
    expect(parseWalletAddressFunds('not json')).toBeUndefined();
    expect(parseWalletAddressFunds(answer({balance: '1'}, false))).toBeUndefined();
    expect(parseWalletAddressFunds(answer({balance: '-1'}))).toBeUndefined();
    expect(parseWalletAddressFunds(answer({balance: 1.5}))).toBeUndefined();
    expect(parseWalletAddressFunds(answer({balance: 2 ** 60}))).toBeUndefined();
    expect(parseWalletAddressFunds(answer(null))).toBeUndefined();
  });
});

describe('wallet currency order', () => {
  const CODES = ['RUB', 'GBP', 'EUR', 'USD', 'UAH', 'JPY', 'AED'];

  it('puts the chosen one first, then USD and EUR, the rest by code', () => {
    expect(sortWalletCurrencies(CODES, 'JPY', [])).toEqual(['JPY', 'USD', 'EUR', 'AED', 'GBP', 'RUB', 'UAH']);
  });

  it('adds the money of the app\'s and the browser\'s languages after EUR', () => {
    expect(sortWalletCurrencies(CODES, 'USD', ['uk', 'en-GB', 'ru'])).toEqual(['USD', 'EUR', 'UAH', 'GBP', 'RUB', 'AED', 'JPY']);
  });

  it('skips a language whose currency has no rate, and one it cannot read', () => {
    expect(sortWalletCurrencies(['USD', 'EUR', 'GBP'], 'EUR', ['de-CH', 'not a tag'])).toEqual(['EUR', 'USD', 'GBP']);
  });

  it('adds the money of the phone number\'s country right after EUR (Android: phone_country_iso2)', () => {
    expect(sortWalletCurrencies(CODES, 'USD', ['en-GB'], 'ae')).toEqual(['USD', 'EUR', 'AED', 'GBP', 'JPY', 'RUB', 'UAH']);
    expect(sortWalletCurrencies(CODES, 'USD', [], 'BR')).toEqual(['USD', 'EUR', 'AED', 'GBP', 'JPY', 'RUB', 'UAH']);
    expect(sortWalletCurrencies(CODES, 'USD', [], undefined)).toEqual(['USD', 'EUR', 'AED', 'GBP', 'JPY', 'RUB', 'UAH']);
  });

  it('tells which of them are the hints the divider follows', () => {
    expect(getWalletCurrencyHints(CODES, 'JPY', ['uk'], 'GB')).toEqual(['JPY', 'USD', 'EUR', 'GBP', 'UAH']);
  });
});

describe('a finger on a wallet gem', () => {
  const pointer = (clientX: number, clientY = 0, type = 'pointermove') => ({clientX, clientY, type, pointerId: 1} as PointerEvent);

  test('each move gives how far the finger went since the last one', () => {
    const pull = new GemPull(pointer(100, 50, 'pointerdown'), 0);
    expect(pull.move(pointer(110, 45), 0.01)).toEqual([10, -5]);
    expect(pull.move(pointer(130, 45), 0.02)).toEqual([20, 0]);
  });

  test('a throw goes at the finger\'s speed over its last 80 ms, not since the press', () => {
    const pull = new GemPull(pointer(0, 0, 'pointerdown'), 0);
    pull.move(pointer(10), 0.5);
    pull.move(pointer(20), 0.55);
    pull.move(pointer(30), 0.6);
    pull.move(pointer(100), 0.65);
    expect(pull.velocity(pointer(100, 0, 'pointerup'), 0.65)).toBeCloseTo((100 - 30) / (0.65 - 0.6));
    expect(new GemPull(pointer(0, 0, 'pointerdown'), 1).velocity(pointer(50, 0, 'pointerup'), 1)).toBe(0);
  });

  test('a short press that hardly moved is a tap; a long, a moved or a cancelled one is not', () => {
    const pull = new GemPull(pointer(0, 0, 'pointerdown'), 0);
    expect(pull.isTap(pointer(6, 6, 'pointerup'), 0.2)).toBe(true);
    expect(pull.isTap(pointer(6, 6, 'pointerup'), 0.3)).toBe(false);
    expect(pull.isTap(pointer(8, 8, 'pointerup'), 0.1)).toBe(false);
    expect(pull.isTap(pointer(0, 0, 'pointercancel'), 0.1)).toBe(false);
  });
});

describe('wallet phrase shares', () => {
  const WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');

  it('pads the seed with spaces to its fixed length and reads the words back', () => {
    const seed = seedFromWords(WORDS);
    expect(seed.length).toBe(PHRASE_SEED_LENGTH);
    expect(seed[seed.length - 1]).toBe(0x20);
    expect(wordsFromSeed(seed)).toEqual(WORDS);
  });

  it('refuses a phrase longer than the seed', () => {
    expect(() => seedFromWords(new Array(40).fill('abandon'))).toThrow();
  });

  it('splits the seed into shares that combine back only all together', () => {
    const seed = seedFromWords(WORDS);
    const shares = splitSeed(seed, 3);
    expect(shares).toHaveLength(3);
    expect(combineShares(shares)).toEqual(seed);
    expect(combineShares(shares.slice(0, 2))).not.toEqual(seed);
  });

  it('seals a share to a holder key and opens it with the holder key', async() => {
    const holder = await generateShareKeyPair();
    const share = splitSeed(seedFromWords(WORDS), 2)[0];
    const sealed = await encryptShare(holder.publicKey, share);
    expect(sealed.length).toBeGreaterThan(32);
    expect(await decryptShare(holder, sealed)).toEqual(share);
  });

  it('does not open a share sealed to another key', async() => {
    const holder = await generateShareKeyPair();
    const other = await generateShareKeyPair();
    const sealed = await encryptShare(holder.publicKey, new Uint8Array(PHRASE_SEED_LENGTH).fill(7));
    await expect(decryptShare(other, sealed)).rejects.toThrow();
  });

  it('reads the TL key part with a long length prefix', () => {
    const share = new Uint8Array(300).map((_, i) => i & 0xff);
    const plain = new Uint8Array(4 + 4 + 300);
    new DataView(plain.buffer).setUint32(0, 0x8b90dd08, true);
    plain.set([254, 300 & 0xff, 300 >> 8, 0], 4);
    plain.set(share, 8);
    expect(parseDecryptedKeyPart(plain)).toEqual(share);
  });
});

describe('top-up rows', () => {
  it('names a top-up by how it was paid: Telegram\'s own provider for crypto, any other for a card (Android)', () => {
    expect(isCryptoTopUp('walt')).toBe(true);
    expect(isCryptoTopUp(' Wallet ')).toBe(true);
    expect(isCryptoTopUp('moonpay')).toBe(false);
    expect(isCryptoTopUp('waltz')).toBe(false);
    expect(isCryptoTopUp(undefined as any)).toBe(false);
  });

  it('writes the provider with its first letter up', () => {
    expect(walletProviderName('moonpay')).toBe('Moonpay');
    expect(walletProviderName('MoonPay')).toBe('MoonPay');
    expect(walletProviderName('1inch')).toBe('1Inch');
    expect(walletProviderName('')).toBe('');
  });
});

describe('a "Sending" row that left without its receipt', () => {
  const TO = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N';
  const TO_NON_BOUNCEABLE = 'UQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqEBI';
  const OTHER = 'UQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPuwA';
  const SENT_AT = 1700000000;
  const row = (extra: Partial<WalletPendingTransfer> = {}): WalletPendingTransfer => ({
    id: 'op-' + Math.random(),
    nanograms: '10000000000',
    address: TO,
    date: SENT_AT * 1000,
    ...extra
  });
  let nextId = 0;
  const sent = (amount: string, extra: Partial<WalletTransaction> = {}): WalletTransaction => ({
    _: 'walletTransaction',
    pFlags: {},
    id: 'tx' + ++nextId,
    amount: '-' + amount,
    fee: '3000000',
    date: SENT_AT + 2,
    peer: {_: 'walletTransactionPeerAddress', address: TO_NON_BOUNCEABLE},
    ...extra
  });

  it('takes its receipt\'s transaction first', () => {
    const own = sent('1000000000');
    expect(findSettledTransfer([sent('10000000000'), own], row(), own.id)).toBe(own);
  });

  it('is the one transfer of its exact amount to its address since it was sent', () => {
    const match = sent('10000000000');
    expect(findSettledTransfer([match], row())).toBe(match);
    expect(findSettledTransfer([sent('1000000000', {date: SENT_AT - 10})], row())).toBeUndefined();
    expect(findSettledTransfer([sent('9999999999')], row())).toBeUndefined();
    expect(findSettledTransfer([sent('10000000000', {peer: {_: 'walletTransactionPeerAddress', address: OTHER}})], row())).toBeUndefined();
    expect(findSettledTransfer([sent('10000000000', {pFlags: {incoming: true}})], row())).toBeUndefined();
    expect(findSettledTransfer([sent('10000000000', {date: SENT_AT - 16})], row())).toBeUndefined();
    expect(findSettledTransfer([sent('10000000000'), sent('10000000000')], row())).toBeUndefined();
  });

  it('is nothing for an attempt that failed', () => {
    expect(findSettledTransfer([sent('10000000000')], row({failed: true}))).toBeUndefined();
  });

  it('sending the whole balance, may be off the quote by the fee it paid, and no more', () => {
    const all = row({nanograms: '9996000000', sendAll: true});
    const paidLess = sent('9997500000', {fee: '2500000'});
    expect(findSettledTransfer([paidLess], all)).toBe(paidLess);
    const paidMore = sent('9994000000', {fee: '6000000'});
    expect(findSettledTransfer([paidMore], all)).toBe(paidMore);
    expect(findSettledTransfer([sent('9990000000', {fee: '3000000'})], all)).toBeUndefined();
    expect(findSettledTransfer([sent('9997500000', {fee: '2500000'})], row({nanograms: '9996000000'}))).toBeUndefined();
  });

  it('a collectible\'s is the transfer of that collectible, never one of Grams', () => {
    const nft = {address: 'EQnft'} as WalletNftItem;
    const moved = sent('50000000', {nft});
    expect(findSettledTransfer([moved], row({nanograms: '50000000', nft}))).toBe(moved);
    expect(findSettledTransfer([sent('50000000')], row({nanograms: '50000000', nft}))).toBeUndefined();
    expect(findSettledTransfer([moved], row({nanograms: '50000000'}))).toBeUndefined();
  });
});
