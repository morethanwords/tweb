import type SliderSuperTab from '@components/sliderTab';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

/** Nothing is opened over another screen: `tab` may have been left before the answer, which a toast tells of then */
export default function openPasswordSet(tab: SliderSuperTab, messageFor: 'password' | 'email') {
  if(!tab.slider.getHistory().includes(tab)) {
    toastNew({langPackKey: messageFor === 'password' ? 'TwoStepVerificationPasswordSet' : 'TwoStepVerificationEmailSet'});
    return;
  }

  tab.slider.createTab(hotReloadGuard.tabs.AppTwoStepVerificationSetTab).open({messageFor});
}

export function passwordSetError(tab: SliderSuperTab, error: ApiError) {
  if(error?.type !== 'PASSWORD_RECOVERY_EXPIRED' && error?.type !== 'CODE_INVALID') {
    return toastError(error, 'password set error', tab.managers);
  }

  const history = tab.slider.getHistory();
  if(history[history.length - 1] !== tab) return;
  toastNew({langPackKey: error.type === 'CODE_INVALID' ? 'TwoStepAuth.RecoveryCodeInvalid' : 'TwoStepAuth.RecoveryCodeExpired'});
  tab.slider.closeTabsUntilTab(tab.slider.getTab(hotReloadGuard.tabs.AppTwoStepVerificationEmailConfirmationTab));
}
