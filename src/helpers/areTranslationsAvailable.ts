import type {MTAppConfig} from '@/appConfig';

/**
 * Whether the server lets the account translate: one message asked for (`manual`), or a whole chat — a feed — as it
 * comes. A frozen account translates nothing.
 */
export default function areTranslationsAvailable(appConfig: MTAppConfig, manual?: boolean) {
  if(!appConfig || appConfig.freeze_since_date) {
    return false;
  }

  return (manual ? appConfig.translations_manual_enabled : appConfig.translations_auto_enabled) === 'enabled';
}
