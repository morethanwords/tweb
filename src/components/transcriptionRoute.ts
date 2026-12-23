import {showTranscriptionPremiumToast} from '@components/transcriptionPremium';

/** None where the route would be the server's without Premium (offered then, while `isCurrent`) or could not be told. */
export async function resolveMessageTranscriptionRoute(isPremium: boolean, isCurrent: () => boolean) {
  // Keep the speech engine out of the voice-row import graph by loading the route on demand.
  const {resolveTranscriptionRoute} = await import('@lib/dictation/messageTranscription');
  const route = await resolveTranscriptionRoute(isPremium).catch((): undefined => undefined);
  if(route === 'premium' && isCurrent()) showTranscriptionPremiumToast();
  return route === 'device' || route === 'cloud' ? route : undefined;
}
