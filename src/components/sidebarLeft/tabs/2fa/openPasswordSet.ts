import type SliderSuperTab from '@components/sliderTab';
import {toastNew} from '@components/toast';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

/** Nothing is opened over another screen: `tab` may have been left before the answer, which a toast tells of then */
export default function openPasswordSet(tab: SliderSuperTab, messageFor: 'password' | 'email') {
  if(!tab.slider.getHistory().includes(tab)) {
    toastNew({langPackKey: messageFor === 'password' ? 'TwoStepVerificationPasswordSet' : 'TwoStepVerificationEmailSet'});
    return;
  }

  tab.slider.createTab(hotReloadGuard.tabs.AppTwoStepVerificationSetTab).open({messageFor});
}
