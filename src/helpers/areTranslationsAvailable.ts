import type {MTAppConfig} from '@/appConfig';

export default function areTranslationsAvailable(appConfig: MTAppConfig, manual?: boolean) {
  if(!appConfig || appConfig.freeze_since_date) {
    return false;
  }

  return (manual ? appConfig.translations_manual_enabled : appConfig.translations_auto_enabled) === 'enabled';
}
