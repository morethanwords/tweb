import {onMount} from 'solid-js';

import {EnterEmailStep} from '@components/emailVerification';

import AuthCard from '@/pages/AuthCard';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import {restartLoginIfExpired} from '@/pages/sentCode';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'emailSetup'}>;

export default function EmailSetupCard(props: {spec: Spec}) {
  const {managers, navigate} = useAuthFlow();
  const {phone_number, phone_code_hash} = props.spec.payload;

  onMount(() => {
    managers.appStateManager.pushToState('authState', {
      _: 'authStateEmailSetup',
      phone_number,
      phone_code_hash
    });
  });

  return (
    <AuthCard inputWrapper={false}>
      <EnterEmailStep
        isInitialSetup
        variant="card"
        managers={managers}
        purpose={{_: 'emailVerifyPurposeLoginSetup', phone_number, phone_code_hash}}
        onCodeSent={(sentCode) => navigate({
          name: 'emailSetupCode',
          payload: {phone_number, phone_code_hash, sentCode}
        })}
        onError={(err) => restartLoginIfExpired(err, navigate, phone_number)}
        // the login pauses here, so this is the only way back to a mistyped
        // number — the host's corner button belongs to account switching, and a
        // reload restores this very card
        secondaryAction={{text: 'Login.EditPhone', onClick: () => navigate({name: 'signIn', payload: {phone_number}})}}
      />
    </AuthCard>
  );
}
