/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {BotInfo} from '@layer';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';

export const BOT_DEFAULT_PRIVACY_POLICY_URL = 'https://telegram.org/privacy-tpa';

export function botHasPrivacyCommand(botInfo: BotInfo.botInfo) {
  return botInfo.commands?.some((c) => c.command === 'privacy') ?? false;
}

export function resolveBotPrivacyPolicy(botInfo: BotInfo.botInfo): {url: string} | {sendCommand: true} {
  if(botInfo.privacy_policy_url) return {url: botInfo.privacy_policy_url};
  if(!botHasPrivacyCommand(botInfo)) return {url: BOT_DEFAULT_PRIVACY_POLICY_URL};
  return {sendCommand: true};
}

export function openBotPrivacyPolicy(botInfo: BotInfo.botInfo, sendPrivacyCommand: () => void) {
  const resolved = resolveBotPrivacyPolicy(botInfo);
  if('url' in resolved) {
    safeWindowOpen(resolved.url);
    return;
  }

  sendPrivacyCommand();
}
