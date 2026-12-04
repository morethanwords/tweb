import {IS_WORKER} from '@helpers/context';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import sessionStorage from '@lib/sessionStorage';


/**
 * Carries the passcode-derived key across the reload an account switch (or a log out
 * with several accounts) performs, so the user is not asked for the passcode again in
 * the middle of the flow.
 *
 * It lives in `window.sessionStorage`, NOT in the localStorage-backed `sessionStorage`
 * controller: this key decrypts `localStorage__encrypted`, which holds every account's
 * MTProto auth keys, so writing it to disk would hand the whole passcode-protected
 * store to anyone able to read the browser profile — precisely the adversary the
 * passcode exists to stop. `window.sessionStorage` is tab-scoped and dies with the tab,
 * so a switch interrupted by a crash or a closed tab cannot leave the key behind.
 */
const HANDOFF_KEY = 'encryption_key_handoff';
/**
 * The key is for the reload it is written before, which takes seconds, and for no start after it: a tab that does not
 * reload then (one in the background, one the browser restores later with its storage) may come to it after the
 * client has been locked. It is kept with its time, and refused when old or without one
 */
const HANDOFF_TTL = 15e3;

/**
 * Nor for a start after every tab of the site has started again - a lock among the reasons, which no key may outlive.
 * Those starts are counted in the site's storage, by the tab that asks for them before it asks and by every tab that
 * hears it: a page on its way to the next one hears nothing, and the next one sees the count it was not handed over at
 */
const SITE_STARTS_KEY = 'tweb-site-starts';

const countSiteStarts = () => window.localStorage.getItem(SITE_STARTS_KEY) || '0';

// * this page has started again with the site: it hands no key over any more
let siteStartingAgain = false;

// * each time: a lock asked for (its screen coming in) and then told to the site are two, and a key handed over between
// * them, by another tab, is void too
export function noteSiteStartingAgain() {
  siteStartingAgain = true;
  try {
    window.sessionStorage.removeItem(HANDOFF_KEY);
    window.localStorage.setItem(SITE_STARTS_KEY, '' + (+countSiteStarts() + 1));
  } catch(err) {}
}

/**
 * Only reachable in a window realm; the worker routes here over MTProtoMessagePort. `siteStarts`: the count as it was
 * when the key was to be handed over - read before anything is awaited
 */
export function writeEncryptionKeyHandoff(base64Key: string, siteStarts?: string) {
  if(siteStartingAgain) {
    return;
  }

  try {
    window.sessionStorage.setItem(HANDOFF_KEY, [Date.now(), siteStarts ?? countSiteStarts(), base64Key].join(':'));
  } catch(err) {
    // storage can be unavailable (private mode, storage disabled) — the user just
    // gets the passcode prompt after the reload, which fails closed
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

// * taken out of the tab's storage as the page starts, not when its app does: a tab in the background starts its app
// * only once it is looked at, and the key would wait there until then - through a lock that reloads every tab, and on
// * the disk, where the browser keeps a tab's storage to restore it
let handedOffKey = IS_WORKER ? undefined : readEncryptionKeyHandoff();

/**
 * As late as the start can: the page hears the site start again from the moment it is evaluated, and what started
 * before that is counted
 */
export function takeEncryptionKeyHandoff() {
  const handedOff = handedOffKey;
  handedOffKey = undefined;
  let base64Key: string;
  try {
    base64Key = handedOff?.siteStarts === countSiteStarts() ? handedOff.base64Key : undefined;
  } catch(err) {}

  // Builds before this fix persisted the key to localStorage; drop whatever they left
  // on disk, otherwise it stays there decrypting the store forever. This runs on every
  // startup, so swallow the rejection storage-offline (private mode) would produce.
  sessionStorage.delete('encryption_key').catch(() => {});

  return base64Key;
}
