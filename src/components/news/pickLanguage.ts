import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * Every language in a list to pick from (`multi`: several). Not for an account the tab has left by the time the list
 * could open, nor its answer: what was picked there is not the next account's.
 */
export default async function pickNewsLanguage<T extends boolean>(multi: T, selected?: TranslatableLanguageISO[]) {
  const session = getAccountSession();
  const {pickLanguage} = await import('@components/chat/translation');
  if(isSessionLeaving(session)) {
    throw new Error('NEWS_SESSION_LEFT');
  }

  const picked = await (pickLanguage(multi, selected) as Promise<T extends true ? TranslatableLanguageISO[] : TranslatableLanguageISO>);
  if(isSessionLeaving(session)) {
    throw new Error('NEWS_SESSION_LEFT');
  }

  return picked;
}
