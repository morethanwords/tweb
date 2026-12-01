/*
 * A connected app's name is the app's own words, and it opens the line of its request in the Telegram service chat —
 * in the chat, its row in the chat list and the notification. It is shown on one line, without the marks that turn
 * the words around it, and no longer than a name (64 characters, as the desktop client): the client's own words
 * follow it at once, however long a name the app wrote.
 */

import {beforeAll, describe, expect, test, vi} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import I18n from '@lib/langPack';
import lang from '@/lang';
import {DAPP_NAME_SPEECH, DAPP_NAME_SPEECH_CUT} from '@/tests/helpers/dappNames';

// * the worker proxy is not needed to write a service message's line
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let wrapMessageActionTextNew: typeof import('@components/wrappers/messageActionTextNew').default;

beforeAll(async() => {
  stubBrowserGlobals();
  // * the app's own English strings, as the client applies a language pack
  I18n.applyLangPack({_: 'langPackDifference', from_version: 0, version: 0, lang_code: undefined, strings: I18n.formatLocalStrings(lang)} as any);
  wrapMessageActionTextNew = (await import('@components/wrappers/messageActionTextNew')).default;
});

/** the line of a pending transfer request from an app of this name, as a notification reads it */
async function requestLine(dappName: string) {
  const message: any = {
    _: 'messageService',
    id: 1,
    mid: 1,
    peerId: 777000,
    fromId: 777000,
    date: Math.floor(Date.now() / 1000),
    pFlags: {},
    action: {
      _: 'messageActionWalletTonConnectRequest',
      pFlags: {},
      session_id: '1',
      expires: Math.floor(Date.now() / 1000) + 3600,
      dapp_name: dappName
    }
  };

  return wrapMessageActionTextNew({message, plain: true}) as Promise<string>;
}

const pending = (name: string) => I18n.format('WalletTonConnectRequestAppPending', true, [name]);

describe('a connected app\'s request in the service chat', () => {
  test('names an app of an ordinary name as it is', async() => {
    expect(await requestLine('Fragment')).toBe('Fragment requests a transaction. Click to review.');
  });

  test('cuts a name longer than a name, and what pads it, before the client\'s words', async() => {
    expect(await requestLine(DAPP_NAME_SPEECH + '\u2800'.repeat(1900))).toBe(pending(DAPP_NAME_SPEECH_CUT));
  });

  test('puts a name on one line, without the marks that turn the words around it', async() => {
    expect(await requestLine('Fragment\n\u202eMarket\u2066 \u061cApp\u2069')).toBe(pending('Fragment Market App'));
  });
});
