import {Accessor, batch, createMemo, createReaction, createRoot, createSignal, onCleanup} from 'solid-js';
import {Middleware} from '@helpers/middleware';
import useDynamicCachedValue from '@helpers/solid/useDynamicCachedValue';
import rootScope, {BroadcastEventsListeners} from '@lib/rootScope';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import bigInt from 'big-integer';
import {hotListen} from '@helpers/hotModule';
import {randomLong} from '@helpers/random';

const [stars, setStars] = createSignal<Long>();
const [reservedStars, setReservedStars] = createSignal<number>(0);
// * what this tab holds back, by reservation: every tab of the account hears of every payment, and lets go of its own
// * reservations only
const reservations: Map<string, number> = new Map();

const [tonBalance, setTonBalance] = createSignal<Long>();
const [reservedTonBalance, setReservedTonBalance] = createSignal<number>(0);
const [hasTonTransactions, setHasTonTransactions] = createSignal(false);

const fetchStars = () => rootScope.managers.appPaymentsManager.getStarsStatus(true).then((starsStatus) => setStars(formatStarsAmount(starsStatus.balance)));
const fetchTonBalance = () => rootScope.managers.appPaymentsManager.getStarsStatusTon(true).then((starsStatus) => {
  batch(() => {
    setTonBalance(starsStatus.balance.amount);
    setHasTonTransactions((hasTransactions) => hasTransactions || !!starsStatus.history?.length);
  });
});

export function prefetchStars(middleware: Middleware) {
  return createRoot((dispose) => {
    middleware.onClean(dispose);
    const stars = useStars();
    if(stars() !== undefined) {
      return stars();
    }

    return new Promise<Long>((resolve) => {
      createReaction(() => resolve(stars()))(stars);
    });
  });
}

export {hasTonTransactions};

/**
 * Holds `amount` stars back in this tab for a payment it confirmed that can still be undone: a reservation of its own,
 * or more of `reservationId`. The id goes with the payment, and what the payment comes to lets them go
 */
export function reserveStars(amount: number, reservationId?: string) {
  reservationId ??= randomLong();
  reservations.set(reservationId, (reservations.get(reservationId) || 0) + amount);
  setReservedStars((reserved) => reserved + amount);
  return reservationId;
}

/**
 * Lets go of `amount` of what `reservationId` holds back in this tab, or of all of it - of nothing for a reservation
 * of another tab
 */
export function releaseReservedStars(reservationId: string, amount = Infinity) {
  const held = reservations.get(reservationId);
  if(!held) {
    return;
  }

  const released = Math.min(held, amount);
  if(released < held) {
    reservations.set(reservationId, held - released);
  } else {
    reservations.delete(reservationId);
  }

  setReservedStars((reserved) => reserved - released);
}

// * a paid send the server turned away for want of stars: what it held back is let go, once per tab
hotListen(import.meta.hot, rootScope, 'insufficent_stars_for_message', ({reservationId, reservedStars}) => {
  if(reservationId) {
    releaseReservedStars(reservationId, reservedStars);
  }
});

let cached: Accessor<Long>;
let cachedTon: Accessor<Long>;

// * the balances are the account's own
hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  batch(() => {
    setStars(undefined);
    reservations.clear();
    setReservedStars(0);
    setTonBalance(undefined);
    setReservedTonBalance(0);
    setHasTonTransactions(false);
  });

  cached && fetchStars();
  cachedTon && fetchTonBalance();
});
function _useStars(ton: boolean) {
  if(ton && cachedTon) {
    return cachedTon;
  } else if(!ton && cached) {
    return cached;
  }

  return useDynamicCachedValue(() => 'useStars' + (ton ? 'ton' : ''), () => {
    (ton ? fetchTonBalance : fetchStars)();
    const handler: BroadcastEventsListeners['stars_balance'] = ({balance, fulfilledReservedStars, ton: isTon}) => {
      batch(() => {
        (isTon ? setTonBalance : setStars)(balance);
        if(isTon) setHasTonTransactions(true);
        // * both currencies' listeners hear every balance: what stars payments held back is let go by the stars one, once
        if(fulfilledReservedStars && !isTon && !ton) {
          for(const reservationId in fulfilledReservedStars) {
            releaseReservedStars(reservationId, fulfilledReservedStars[reservationId]);
          }
        }
      });
    }
    rootScope.addEventListener('stars_balance', handler);

    // const interval = setInterval(() => {
    //   fetchStars();
    // }, 60e3);

    onCleanup(() => {
      // clearInterval(interval);
      rootScope.removeEventListener('stars_balance', handler);
    });

    // return stars;
    return createMemo(() => {
      if(ton) {
        return bigInt(tonBalance() as string).minus(reservedTonBalance()).toString();
      }
      return +stars() - +reservedStars();
    });
  })();
}

// * cache once and for all
export default function useStars(ton = false) {
  if(ton) {
    return cachedTon ??= createRoot(() => _useStars(ton));
  }

  return cached ??= createRoot(() => _useStars(ton));
}
