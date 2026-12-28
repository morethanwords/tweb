import type {MTAppConfig} from '@/appConfig';

/** Telegram's own bots: their mini apps open unasked and may read the clipboard, as an installed attach menu bot's do */
export default function isWhitelistedBot(botId: BotId, appConfig: MTAppConfig | undefined) {
  return !!appConfig?.whitelisted_bots?.some((id) => +id === +botId);
}
