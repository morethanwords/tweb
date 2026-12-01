import rootScope from '@lib/rootScope';

/**
 * The sandbox's account with or without Premium while a story's popup is open (its own account may have either), in
 * this tab only - the other tabs of a signed-in account keep the Premium it has: returns what gives back the Premium
 * it had
 */
export default function setSandboxPremium(premium: boolean) {
  const had = rootScope.premium;
  rootScope.dispatchEventSingle('premium_toggle', premium);
  return () => rootScope.dispatchEventSingle('premium_toggle', had);
}
