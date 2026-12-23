import EventListenerBase from '@helpers/eventListenerBase';
import type {StarsAmount} from '@layer';

/**
 * The root scope the stars store (`@stores/stars`) hears and asks, for a mock of `@lib/rootScope`: its events, and the
 * account's balance of Stars and of TON (in nanotons). A `vi.mock` factory takes it with `await import(...)`
 */
export default function makeStarsRootScope(balances: {stars: string, ton: string}) {
  const status = (balance: StarsAmount) => Promise.resolve({balance});
  return Object.assign(new EventListenerBase(), {
    managers: {
      appPaymentsManager: {
        getStarsStatus: () => status({_: 'starsAmount', amount: balances.stars, nanos: 0}),
        getStarsStatusTon: () => status({_: 'starsTonAmount', amount: balances.ton})
      }
    }
  });
}
