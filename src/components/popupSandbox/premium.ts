import rootScope from '@lib/rootScope';

/** This tab only; returns the call that restores the Premium it had. */
export default function setSandboxPremium(premium: boolean) {
  const had = rootScope.premium;
  rootScope.dispatchEventSingle('premium_toggle', premium);
  return () => rootScope.dispatchEventSingle('premium_toggle', had);
}
