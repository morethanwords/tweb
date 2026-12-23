import type {PrivacyRule} from '@layer';
import getPrivacyRulesDetails from '@appManagers/utils/privacy/getPrivacyRulesDetails';
import PrivacyType from '@appManagers/utils/privacy/privacyType';
import toHHMMSS from '@helpers/string/toHHMMSS';
import type {Caption} from '@components/popups/myQrCode/caption';

export type OwnLinkKind = 'username' | 'phone' | 'contact';

export const EXPIRY_CUTOFF_SECONDS = 3;

const decidingType = (rules: PrivacyRule[]) => getPrivacyRulesDetails(rules).type;

/**
 * Whether `t.me/+<phone>` reaches us, as `QrShareServer.isPhonePublic` decides: a number shown to everybody or to
 * contacts does; a hidden one does while finding us by it is open to everybody (or left unset). Rules that have not
 * loaded say no.
 */
export function isPhonePublic(phoneRules: PrivacyRule[] | undefined, addedByPhoneRules: PrivacyRule[] | undefined) {
  if(!phoneRules) return false;
  const shown = decidingType(phoneRules);
  if(shown === PrivacyType.Everybody || shown === PrivacyType.Contacts) return true;
  if(!addedByPhoneRules?.length) return true;
  return decidingType(addedByPhoneRules) === PrivacyType.Everybody;
}

export function chooseOwnLink(options: {
  username?: string,
  phone?: string,
  phoneRules?: PrivacyRule[],
  addedByPhoneRules?: PrivacyRule[]
}): OwnLinkKind {
  if(options.username) return 'username';
  if(options.phone && isPhonePublic(options.phoneRules, options.addedByPhoneRules)) return 'phone';
  return 'contact';
}

export function buildPhoneUrl(phone: string) {
  return `https://t.me/+${phone}`;
}

export function linkCaption(kind: 'username' | 'phone', value: string): Caption {
  return kind === 'username' ? {text: '@' + value.toUpperCase(), kind} : {text: '+' + value, kind};
}

/** The seconds a code still has, rounded up so that the last one shows as 0:01 and 0:00 means gone */
export function secondsLeft(expires: number, now = Date.now()) {
  return Math.max(0, Math.ceil((expires * 1000 - now) / 1000));
}

export function isExpiring(left: number | undefined) {
  return left !== undefined && left <= EXPIRY_CUTOFF_SECONDS;
}

export function formatCountdown(seconds: number) {
  return toHHMMSS(Math.max(0, Math.floor(seconds)));
}

export function freeLink(plainUrl: string, token: string) {
  return plainUrl + (plainUrl.includes('?') ? '&' : '?') + 'free=' + encodeURIComponent(token);
}
