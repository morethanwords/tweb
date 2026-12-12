/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {MTAppConfig} from '@/appConfig';
import {IS_BETA, IS_PREVIEW} from '@config/debug';

/** Until this is true nothing leads into the wallet (no menu item, Settings row, search result, Send Money, wallet or TON Connect link, TON address menu, transfer details). Not a setting: it is flipped here, at the release. Dev and preview builds, and the popup sandbox, show it regardless. */
export const WALLET_RELEASED = false;

export function isWalletReleased() {
  return WALLET_RELEASED || IS_BETA || IS_PREVIEW;
}

export function isWalletAvailable(appConfig: Pick<MTAppConfig, 'wallet_available'>) {
  return isWalletReleased() && appConfig.wallet_available !== false;
}
