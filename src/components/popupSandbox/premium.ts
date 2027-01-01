import rootScope from '@lib/rootScope';

// * the account's own, kept while any story holds an override: one taken over another must not take the other for it
let overrides = 0;
let accountPremium: boolean;

const setPremium = (isPremium: boolean) => rootScope.dispatchEventSingle('premium_toggle_private', {isNew: false, isPremium});

/** This tab only; returns the call that ends the override, the last of them giving the account's Premium back. */
export default function setSandboxPremium(premium: boolean) {
  if(!overrides++) accountPremium = rootScope.premium;
  setPremium(premium);
  let ended = false;
  return () => {
    if(ended) return;
    ended = true;
    if(!--overrides) setPremium(accountPremium);
  };
}
