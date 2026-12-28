import simpleConfirmation from '@components/popups/simpleConfirmation';
import {toast} from '@components/toast';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import formatDuration from '@helpers/formatDuration';
import type {LangPackKey} from '@lib/langPack';
import type {useAuthFlow} from '@/pages/authFlow';
import loginError from '@/pages/loginError';

/** The way on for one who has neither the password nor the recovery email; rejects when they change their mind */
export default async function resetForgottenAccount(
  whyLangKey: LangPackKey,
  {managers, navigate}: Pick<ReturnType<typeof useAuthFlow>, 'managers' | 'navigate'>
) {
  await simpleConfirmation({
    titleLangKey: 'Login.ResetPassword.Title',
    descriptionLangKey: whyLangKey,
    button: {
      langKey: 'Login.ResetPassword.ResetAccount',
      isDanger: true
    }
  });

  await simpleConfirmation({
    titleLangKey: 'Login.ResetAccount.Title',
    descriptionLangKey: 'Login.ResetAccount.Text',
    button: {
      langKey: 'Login.ResetPassword.ResetAccount',
      isDanger: true
    }
  });

  await managers.appAccountManager.deleteAccount('Forgot password').then(() => {
    navigate({name: 'signIn'});
  }).catch((err: ApiError) => {
    if(err.type === '2FA_RECENT_CONFIRM') {
      simpleConfirmation({
        titleLangKey: 'Login.ResetAccountFail.Title',
        descriptionLangKey: 'Login.ResetAccountFail.TextCancelled',
        button: {langKey: 'OK'}
      });
    } else if(err.type?.startsWith('2FA_CONFIRM_WAIT_')) {
      const waitTime = +err.type.replace('2FA_CONFIRM_WAIT_', '');
      simpleConfirmation({
        titleLangKey: 'Login.ResetAccountFail.Title',
        descriptionLangKey: 'Login.ResetAccountFail.TextWait',
        descriptionArgs: [wrapFormattedDuration(formatDuration(waitTime))],
        button: {langKey: 'OK'}
      });
    } else {
      console.error(err);
      toast(loginError(err));
    }
  });
}
