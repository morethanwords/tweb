import appNavigationController from '@components/appNavigationController';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {AccountSession, getAccountSession, getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {ReadingManagers} from '@lib/managers';

// * in the tab's own session, by slot: when the tabs last started again for that slot's managers, and when this tab
// * last started again itself for want of that restart
const START_AGAIN_TURN = 'tweb-slot-managers-start-again-';
const START_ITSELF_TURN = 'tweb-slot-managers-start-itself-';
// * a restart that did not help is not made again sooner
const START_AGAIN_INTERVAL = 60e3;
// * in the tab's own session: the account the tabs started again over as one was being added in it - its slot and its
// * user
const ADD_ACCOUNT_AFTER_START = 'tweb-add-account-after-start';
// * how long the tab waits for the worker's word on its slot before it goes on: the managers go all the same once it
// * comes
const ANSWER_TIMEOUT = 3e3;
// * how long a starting tab waits for the restart of every tab before it starts again itself
const RESTART_WAIT = 30e3;

const setAddingAccount = (over: AccountSession | false) => {
  try {
    if(over) window.sessionStorage.setItem(ADD_ACCOUNT_AFTER_START, over.accountNumber + ':' + rootScope.myId);
    else window.sessionStorage.removeItem(ADD_ACCOUNT_AFTER_START);
  } catch(err) {}
};

// * they serve the slot (`true`), or the worker could not let them go (`null`): nothing went
const stay = (servedNow: boolean) => servedNow === true || servedNow === null;

/**
 * Whether the tab may go on with these managers of the slot `accountNumber`: they act for the session the slot holds now
 * - for nobody, in a slot nobody is signed in to (`apiManager.servesSlot`). Web A signs accounts in and out of the slots
 * while the worker lives on, and managers that acted for an account gone from its slot since keep all of it: what the
 * tab shows or signs in through them would be that account's. Then they go as a session the server refused goes, with
 * nothing signed out, and every tab of the worker starts again with a worker that reads the slot as it is - this one at
 * `url` (where any tab of such a slot goes, without it), and with `addAccount` it goes on adding the account once it is
 * back, unless the user has closed the sign-in by then (`addAccount` says whether it is still open). Both only while the
 * account the tab showed as it asked does: a switch since stays. `false` while that happens - or, for a tab `starting`,
 * nothing: it waits for the restart, and starts again itself at `url` if none comes in a while. The same while they go
 * already: this tab starts again with the rest.
 *
 * Not again for the slot within a minute (a restart that did not help would come round for good), nor the tab's own:
 * nothing the user asked for is done through them then, and a tab `starting` goes on as before. A worker that cannot
 * tell, or is not heard from in time, stops nothing; once it has said they serve the slot no more, nothing goes through
 * them but on its word that they do again - a user is not kept waiting for it, a tab `starting` is, as for the restart
 */
export default async function isSlotServed(
  accountNumber: ActiveAccountNumber,
  managers: ReadingManagers,
  options: {url?: URL, addAccount?: () => boolean, starting?: boolean} = {}
) {
  // * the account the tab shows as it asks
  const session = getAccountSession();
  const {apiManager} = managers;
  const answer = apiManager.servesSlot().catch((err): boolean => {
    console.error('whether the managers of the slot serve it could not be told', err);
    return true;
  });

  // * acted on whenever it comes
  const decided = answer.then(async(served) => {
    if(served) {
      return true;
    }

    // * they go already, or are let go of now
    const going = served === undefined;
    const turn = START_AGAIN_TURN + accountNumber;
    if(!going && !appNavigationController.takeReloadTurn(turn, START_AGAIN_INTERVAL)) {
      console.error('the managers of the slot act for another account, and the tabs have started again for it just now');
      return !!options.starting;
    }

    // * this tab starts again with the rest, and goes on with what it was doing once it is back
    const startAgainWithTabs = (starting: boolean) => {
      options.addAccount && setAddingAccount(starting && options.addAccount() && session);
      apiManagerProxy.startAgainAt(options.url, session, starting);
    };

    startAgainWithTabs(true);
    // * nothing goes through them while every tab of the worker starts again: a tab starting waits for it
    const restartWaited = options.starting ? pause(RESTART_WAIT) : undefined;
    const startAgainItself = async() => {
      await restartWaited;
      // * the restart under way: not before it, nor over another account the tab has gone on to show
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
      // * the page goes
      return new Promise<boolean>(noop);
    };

    if(going) {
      return options.starting ? startAgainItself() : false;
    }

    // * unless they stay: no restart to go on after then, nor to wait for. Whenever the worker says so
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
    // * over the account the tab is back with
    return over === getCurrentAccount() + ':' + rootScope.myId;
  } catch(err) {
    return false;
  }
}
