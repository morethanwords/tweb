import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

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
