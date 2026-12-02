import {createRoot, createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import type {UnconfirmedAuthorization} from '@appManagers/appAccountManager';
import latestAnswer from '@helpers/latestAnswer';

const [authorizations, setAuthorizations] = createRoot(() => {
  return createSignal<UnconfirmedAuthorization[]>([]);
});

let loaded = false;
const answers = latestAnswer(setAuthorizations);

function fetchAuthorizations() {
  void answers.take(rootScope.managers.appAccountManager.getUnconfirmedAuthorizations());
}

export default function useUnconfirmedAuthorizations() {
  if(!loaded) {
    loaded = true;

    rootScope.addEventListener('unconfirmed_authorizations_update', answers.report);

    // * the sign-ins waiting for a confirmation are the account's own
    rootScope.addEventListener('account_switched', () => {
      answers.report([]);
      fetchAuthorizations();
    });

    fetchAuthorizations();
  }

  return authorizations;
}
