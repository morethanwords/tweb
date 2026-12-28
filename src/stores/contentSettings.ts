import {createEffect, createMemo, createRoot, createSignal} from 'solid-js';
import {appState, useAppState} from '@stores/appState';
import {IgnoredRestrictionReasons, makeIgnoredRestrictionReasons, setIgnoredRestrictionReasons} from '@helpers/restrictions';
import {hotEffect} from '@helpers/hotModule';
import isSensitiveContentBlocked from '@helpers/isSensitiveContentBlocked';

// the sensitive restriction holds only where the account may not lift it (appPrivacyManager.isSensitiveBlocked)
export const isAccountSensitiveBlocked = () => isSensitiveContentBlocked(
  !!appState.accountContentSettings?.value?.pFlags.sensitive_can_change,
  !!appState.appConfig?.need_age_video_verification
);

export default function useContentSettings() {
  const [appState] = useAppState();

  // read through `appState` on every access: the root runs at startup, before the state is loaded
  const appConfig = () => appState.appConfig;
  const contentSettings = createMemo(() => appState.accountContentSettings?.value);
  const sensitiveEnabled = createMemo(() => contentSettings()?.pFlags.sensitive_enabled ?? false);
  const sensitiveCanChange = createMemo(() => contentSettings()?.pFlags.sensitive_can_change ?? false);
  const ignoredRestrictionReasons = createMemo(() => {
    return makeIgnoredRestrictionReasons(appConfig()?.ignore_restriction_reasons, contentSettings());
  });
  const needAgeVerification = createMemo(() => appConfig()?.need_age_video_verification ?? false);

  return {
    sensitiveEnabled,
    sensitiveCanChange,
    needAgeVerification,
    ignoredRestrictionReasons
  };
}

const [pageIgnoredRestrictionReasons, setPageIgnoredRestrictionReasons] = createRoot(() => createSignal<IgnoredRestrictionReasons>(new Set()));
export const usePageIgnoredRestrictionReasons = () => pageIgnoredRestrictionReasons;

hotEffect(import.meta.hot, () => createRoot((dispose) => {
  const contentSettings = useContentSettings();
  createEffect(() => {
    const ignored = contentSettings.ignoredRestrictionReasons();
    setIgnoredRestrictionReasons(ignored);
    setPageIgnoredRestrictionReasons(ignored);
  });

  return dispose;
}));
