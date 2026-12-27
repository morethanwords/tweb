import {IS_WORKER} from '@helpers/context';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import sessionStorage from '@lib/sessionStorage';


/** Carries the passcode-derived key across the reload of an account switch (or a log out with several accounts), so the user is not asked again mid-flow. Lives in `window.sessionStorage`, NOT the localStorage-backed `sessionStorage` controller: this key decrypts `localStorage__encrypted` (every account's auth keys), and writing it to disk would hand the store to anyone able to read the browser profile. Tab-scoped, it dies with the tab, so an interrupted switch cannot leave it behind */
const HANDOFF_KEY = 'encryption_key_handoff';
/** The key is for the reload it is written before (seconds), and for no start after it: a tab that does not reload then (in the background, or restored later by the browser) may come to it after the client was locked. It is kept with its time, and refused when old or without one */
const HANDOFF_TTL = 15e3;

/** Nor for a start after every tab of the site has started again (a lock among the reasons). Those starts are counted in the site's storage, by the tab that asks for them before it asks and by every tab that hears it: a page on its way to the next one hears nothing, and the next one sees the count it was not handed over at */
const SITE_STARTS_KEY = 'tweb-site-starts';

const countSiteStarts = () => window.localStorage.getItem(SITE_STARTS_KEY) || '0';

// * this page has started again with the site: it hands no key over any more
let siteStartingAgain = false;

/** The page went through the lock without starting again: it may hand a key over from here on */
export function noteSiteUnlocked() {
  siteStartingAgain = false;
}

// * each time: a lock asked for (its screen coming in) and then told to the site are two, and a key handed over between
// * them, by another tab, is void too
export function noteSiteStartingAgain() {
  siteStartingAgain = true;
  try {
    window.sessionStorage.removeItem(HANDOFF_KEY);
    window.localStorage.setItem(SITE_STARTS_KEY, '' + (+countSiteStarts() + 1));
  } catch(err) {}
}

/** Only reachable in a window realm; the worker routes here over MTProtoMessagePort. `siteStarts`: the count as it was when the key was to be handed over, read before anything is awaited */
export function writeEncryptionKeyHandoff(base64Key: string, siteStarts?: string) {
  if(siteStartingAgain) {
    return;
  }

  try {
    window.sessionStorage.setItem(HANDOFF_KEY, [Date.now(), siteStarts ?? countSiteStarts(), base64Key].join(':'));
  } catch(err) {
  }
}

export async function saveEncryptionKeyForHandoff() {
  const siteStarts = IS_WORKER ? undefined : countSiteStarts();
  const base64Key = await EncryptionKeyStore.getAsBase64();
  if(!base64Key) {
    return;
  }

  if(IS_WORKER) {
    await MTProtoMessagePort.getInstance<false>().invoke('passcodeKeyHandoff', base64Key);
    return;
  }

  writeEncryptionKeyHandoff(base64Key, siteStarts);
}

function readEncryptionKeyHandoff() {
  try {
    const [writtenAt, siteStarts, base64Key] = (window.sessionStorage.getItem(HANDOFF_KEY) || '').split(':');
    window.sessionStorage.removeItem(HANDOFF_KEY);
    const age = Date.now() - +writtenAt;
    return base64Key && age >= 0 && age < HANDOFF_TTL ? {base64Key, siteStarts} : undefined;
  } catch(err) {}
}

// taken out of the tab's storage as the page starts, not when its app does: a background tab starts its app only once looked at, and the key would wait on the disk (where the browser keeps a tab's storage to restore it) through a lock that reloads every tab
let handedOffKey = IS_WORKER ? undefined : readEncryptionKeyHandoff();

export function takeEncryptionKeyHandoff() {
  const handedOff = handedOffKey;
  handedOffKey = undefined;
  let base64Key: string | undefined;
  try {
    base64Key = handedOff?.siteStarts === countSiteStarts() ? handedOff.base64Key : undefined;
  } catch(err) {}

  // builds before this fix persisted the key to localStorage: drop what they left on disk, or it decrypts the store forever. Runs on every startup, so swallow the rejection storage-offline (private mode) would produce
  sessionStorage.delete('encryption_key').catch(() => {});

  return base64Key;
}
