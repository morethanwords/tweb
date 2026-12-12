/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {GemView} from '@components/wallet/visual/gem/stage';

export type WalletChatCardTarget = {
  slot: () => {x: number, y: number, width: number} | undefined,
  await: (awaiting: boolean) => void,
  land: (gem: GemView) => void
};

const targets: Map<string, WalletChatCardTarget> = new Map();

export function registerWalletChatCardTarget(randomId: string, target: WalletChatCardTarget) {
  targets.set(randomId, target);
  return () => {
    if(targets.get(randomId) === target) targets.delete(randomId);
  };
}

export function getWalletChatCardTarget(randomId: string) {
  return targets.get(randomId);
}
