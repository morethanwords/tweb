import AppPaymentsManager from '@appManagers/appPaymentsManager';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import {PaymentsStarsStatus} from '@layer';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';

export function starsStatus(amount: number): PaymentsStarsStatus {
  return {
    _: 'payments.starsStatus',
    balance: {_: 'starsAmount', amount: '' + amount, nanos: 0},
    chats: [],
    users: []
  };
}

export default function makeStarsBalance() {
  const dispatchEvent = vi.fn();
  const {calls, invokeApi} = createDeferredCalls();
  const apiManager = makeApiManagerMethods(invokeApi);

  const payments = new AppPaymentsManager();
  Object.assign(payments, {
    rootScope: {myId: (1 as UserId).toPeerId(false), dispatchEvent},
    apiManager,
    appPeersManager: {saveApiPeers: vi.fn()}
  });

  const updates = new ApiUpdatesManager() as any;
  Object.assign(updates, {appPaymentsManager: payments});

  const answer = (status: PaymentsStarsStatus, index = calls.length - 1) => calls[index].deferred.resolve(status);

  return {
    apiManager,
    payments,
    updates: updates as ApiUpdatesManager,
    balanceEvents: () => dispatchedEvents(dispatchEvent, 'stars_balance'),
    requestCount: () => calls.length,
    callsOf: (method: string) => calls.filter((_, index) => invokeApi.mock.calls[index][0] === method),
    answer,
    async loadBalance(amount: number) {
      const loading = payments.getStarsStatus();
      answer(starsStatus(amount));
      await loading;
    }
  };
}
