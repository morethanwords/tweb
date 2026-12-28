import type {AppManagers} from '@lib/managers';
import createDescriptionFeatures from '@components/popups/descriptionFeatures';
import showPeerPopup from '@components/popups/peer';
import toastError from '@components/toastError';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {APP_TABS} from '@lib/appColumns';
import {i18n} from '@lib/langPack';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

/** What the server refuses an action confirmed by the 2-Step Verification password with, before the password is asked for */
export function isPasswordCheckError(err: ApiError) {
  const type: string | undefined = err?.type;
  return type === 'PASSWORD_MISSING' || !!type?.startsWith('PASSWORD_TOO_FRESH_') || !!type?.startsWith('SESSION_TOO_FRESH_');
}

/** `about` leads to the conditions: "… only if you have:" */
export default function showPasswordCheckError(err: ApiError, about: HTMLElement, managers: AppManagers) {
  const noPassword = err.type === 'PASSWORD_MISSING';
  const description = document.createDocumentFragment();
  description.append(
    about,
    '\n\n',
    createDescriptionFeatures(['OwnershipTransfer.Check.Password', 'OwnershipTransfer.Check.Session'])
  );

  if(!noPassword) {
    description.append('\n', i18n('OwnershipTransfer.Check.Later'));
  }

  const openTwoStepVerification = async() => {
    try {
      const [{openSettingsDeepLink}] = await Promise.all([
        import('@lib/settingsSearch/navigate'),
        mediaSizes.activeScreen !== ScreenSize.large && hotReloadGuard.appImManager.selectTab(APP_TABS.CHATLIST)
      ]);

      // * over Settings, where setting the password returns to
      if(!isSessionLeaving(getManagersSession(managers))) {
        await openSettingsDeepLink('privacy/2sv', '', hotReloadGuard.appSidebarLeft);
      }
    } catch(err) {
      toastError(err as ApiError, 'open two-step verification error', managers);
    }
  };

  showPeerPopup('popup-password-check', {
    titleLangKey: 'OwnershipTransfer.Check.Title',
    description,
    buttons: noPassword ? [{
      langKey: 'TwoStepVerificationSetPassword',
      callback: () => {
        openTwoStepVerification();
      }
    }] : [{langKey: 'OK', isCancel: true}]
  });
}
