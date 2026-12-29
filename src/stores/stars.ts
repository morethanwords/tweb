import {Accessor, batch, createMemo, createRoot, createSignal, onCleanup, untrack} from 'solid-js';
import useDynamicCachedValue from '@helpers/solid/useDynamicCachedValue';
import rootScope, {BroadcastEventsListeners} from '@lib/rootScope';
import formatStarsAmount from '@appManagers/utils/payments/formatStarsAmount';
import bigInt from 'big-integer';
import {hotListen} from '@helpers/hotModule';
import {randomLong} from '@helpers/random';

const [stars, setStars] = createSignal<Long>();
const [reservedStars, setReservedStars] = createSignal<number>(0);
// held back by reservation: every tab hears of every payment and lets go of its own reservations only
const reservations: Map<string, number> = new Map();

const [tonBalance, setTonBalance] = createSignal<Long>();
const [reservedTonBalance, setReservedTonBalance] = createSignal<number>(0);
const [hasTonTransactions, setHasTonTransactions] = createSignal(false);

const fetchStars = (overwrite = true) => rootScope.managers.appPaymentsManager.getStarsStatus(overwrite).then((starsStatus) => setStars(formatStarsAmount(starsStatus.balance)));
const fetchTonBalance = () => rootScope.managers.appPaymentsManager.getStarsStatusTon(true).then((starsStatus) => {
  batch(() => {
    setTonBalance(starsStatus.balance.amount);
    setHasTonTransactions((hasTransactions) => hasTransactions || !!starsStatus.history?.length);
  });
});

/** For when there are too few: those bought on another device may not have reached this tab */
export const refreshStars = (ton?: boolean) => (ton ? fetchTonBalance : fetchStars)().catch((err: ApiError) => {
  // * the account is left: whoever waits must not go on with the next one's balance
  if(err?.type === 'MIDDLEWARE') throw err;
});

export async function prefetchStars() {
  const stars = useStars();
  // * NaN is a balance that is not loaded yet: the request `useStars` has made for it is joined
  if(Number.isNaN(+untrack(stars))) {
    await fetchStars(false);
  }

  return untrack(stars);
}

export {hasTonTransactions};

export function reserveStars(amount: number, reservationId?: string) {
  reservationId ??= randomLong();
  reservations.set(reservationId, (reservations.get(reservationId) || 0) + amount);
  setReservedStars((reserved) => reserved + amount);
  return reservationId;
}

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

hotListen(import.meta.hot, rootScope, 'insufficent_stars_for_message', ({reservationId, reservedStars}) => {
  if(reservationId) {
    releaseReservedStars(reservationId, reservedStars);
  }
});

let cached: Accessor<Long> | undefined;
let cachedTon: Accessor<Long> | undefined;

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
        // Both currency listeners receive this event. Release fulfilled Stars reservations only in the Stars listener.
        if(fulfilledReservedStars && !isTon && !ton) {
          for(const reservationId in fulfilledReservedStars) {
            releaseReservedStars(reservationId, fulfilledReservedStars[reservationId]);
          }
        }
      });
    }
    rootScope.addEventListener('stars_balance', handler);

    onCleanup(() => {
      rootScope.removeEventListener('stars_balance', handler);
    });

    return createMemo(() => {
      if(ton) {
        return bigInt(tonBalance() as string).minus(reservedTonBalance()).toString();
      }
      // * a balance can have a fraction down to a billionth: 10.3 - 3 is 7.300000000000001
      return +(Number(stars()) - +reservedStars()).toFixed(9);
    });
  })();
}

export default function useStars(ton = false) {
  if(ton) {
    return cachedTon ??= createRoot(() => _useStars(ton));
  }

  return cached ??= createRoot(() => _useStars(ton));
}
