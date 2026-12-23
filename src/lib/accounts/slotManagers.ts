import appNavigationController from '@components/appNavigationController';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {AccountSession, getAccountSession, getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {ReadingManagers} from '@lib/managers';

// in the tab's own session, by slot: when the tabs last started again, and when this tab last started again itself
const START_AGAIN_TURN = 'tweb-slot-managers-start-again-';
const START_ITSELF_TURN = 'tweb-slot-managers-start-itself-';
const START_AGAIN_INTERVAL = 60e3;
// in the tab's own session: the slot and user of the account being added when the tabs started again
const ADD_ACCOUNT_AFTER_START = 'tweb-add-account-after-start';
// how long the tab waits for the worker's word on its slot before going on
const ANSWER_TIMEOUT = 3e3;
const RESTART_WAIT = 30e3;

const setAddingAccount = (over: AccountSession | false) => {
  try {
    if(over) window.sessionStorage.setItem(ADD_ACCOUNT_AFTER_START, over.accountNumber + ':' + rootScope.myId);
    else window.sessionStorage.removeItem(ADD_ACCOUNT_AFTER_START);
  } catch(err) {}
};

// they serve the slot (`true`), or the worker could not let them go (`null`)
const stay = (servedNow: boolean) => servedNow === true || servedNow === null;

/**
 * Whether the tab may go on with these managers of `accountNumber`'s slot: Web A signs accounts in and out of the
 * slots while the worker lives on, and managers that acted for an account gone from its slot keep all of it. Then they
 * go as a session the server refused goes and every tab of the worker starts again - this one at `url`, and with
 * `addAccount` it goes on adding the account once back, unless the sign-in was closed; both only while the tab still
 * shows the account it showed as it asked. `false` meanwhile; for a tab `starting`, nothing: it waits for the restart
 * and starts again itself at `url` if none comes.
 *
 * Not again for the slot within a minute (a restart that did not help would come round for good). A worker that cannot
 * tell, or is not heard from in time, stops nothing.
 */
export default async function isSlotServed(
  accountNumber: ActiveAccountNumber,
  managers: ReadingManagers,
  options: {url?: URL, addAccount?: () => boolean, starting?: boolean} = {}
) {
  const session = getAccountSession();
  const {apiManager} = managers;
  const answer = apiManager.servesSlot().catch((err): boolean => {
    console.error('whether the managers of the slot serve it could not be told', err);
    return true;
  });

  const decided = answer.then(async(served) => {
    if(served) {
      return true;
    }

    const going = served === undefined;
    const turn = START_AGAIN_TURN + accountNumber;
    if(!going && !appNavigationController.takeReloadTurn(turn, START_AGAIN_INTERVAL)) {
      console.error('the managers of the slot act for another account, and the tabs have started again for it just now');
      return !!options.starting;
    }

    const startAgainWithTabs = (starting: boolean) => {
      options.addAccount && setAddingAccount(starting && options.addAccount() && session);
      apiManagerProxy.startAgainAt(options.url, session, starting);
    };

    startAgainWithTabs(true);
    const restartWaited = options.starting ? pause(RESTART_WAIT) : undefined;
    const startAgainItself = async() => {
      await restartWaited;
      // the restart under way: not before it, nor over another account the tab has gone on to show
      if(apiManagerProxy.isStartingAgain()) {
        return new Promise<boolean>(noop);
      } else if(session.ended) {
        return true;
      }

      if(!appNavigationController.takeReloadTurn(START_ITSELF_TURN + accountNumber, START_AGAIN_INTERVAL)) {
        console.error('the tabs have not started again for the managers of the slot');
        return true;
      }

      appNavigationController.reload(options.url);
      return new Promise<boolean>(noop);
    };

    if(going) {
      return options.starting ? startAgainItself() : false;
    }

    // unless they stay: no restart to go on after, nor to wait for
    const letGo = apiManager.servesSlot(true).catch((err): boolean => {
      console.error('the managers of the slot could not be let go', err);
      return null;
    }).then((servedNow) => {
      if(stay(servedNow)) {
        startAgainWithTabs(false);
        appNavigationController.releaseReloadTurn(turn);
      }

      return servedNow;
    });

    if(!options.starting) {
      return await withTimeout(letGo, ANSWER_TIMEOUT, false) === true;
    }

    return stay(await Promise.race([letGo, restartWaited.then(() => false)])) || startAgainItself();
  });

  if(!await withTimeout(answer.then(() => true), ANSWER_TIMEOUT, false)) {
    return true;
  }

  return decided;
}

/**
 * Whether the tabs have just started again for an account to be added in this tab (see isSlotServed): once
 */
export function takeAddAccountAfterStart() {
  try {
    const over = window.sessionStorage.getItem(ADD_ACCOUNT_AFTER_START);
    setAddingAccount(false);
    return over === getCurrentAccount() + ':' + rootScope.myId;
  } catch(err) {
    return false;
  }
}
