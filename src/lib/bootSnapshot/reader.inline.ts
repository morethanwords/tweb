/*
 * The boot snapshot's reader: the chat list as the previous session left it (./writer.ts), painted before any of the
 * app's code runs and taken away in the frame the real list's first rows are painted. Inlined into index.html as a
 * classic script where the column is (scripts/inline-scripts-plugin.ts) - the whole point is to come before the
 * modules - so it imports only what runs there: the allowlist (./sanitize.ts) its markup goes through again here,
 * and what the app shares with it.
 *
 * A snapshot is never shown while a passcode is set or being set, and never outlives a completed passcode change past
 * the next start; while the account records are still plain text a snapshot is no more exposed than they are
 * (./common.ts). So it is shown only when the slot's record is in the clear and the same user's, no tab has marked the
 * passcode on, and no tab or worker holds or asks for the passcode's locks alone - the last asked once its styles are in,
 * and nothing is revealed till it answers. All of it is asked again right before it is revealed (`fits`): the slot's
 * record, the snapshot and the window's layout may have changed meanwhile; a mark, a deletion, the slot taken by
 * another account in another tab, or the window resized while it is up takes it away.
 *
 * It is a picture, nothing more: a press on it does nothing (the real list takes its place within a second or so).
 */

import {getAccountKey} from '@lib/accounts/constants';
import {parseStoredJSON, readStoredText} from '@helpers/storedChoice';
import {getBootSnapshotKey, checkBootSnapshot, deleteBootSnapshots, getEntryStylesheet, isPasscodeChanging, isPasscodeMarked, readPlainAccountUserId, readSnapshotLayout, type BootSnapshotEnv, type BootSnapshotRecord} from '@lib/bootSnapshot/common';
import {sanitizeSnapshot, sanitizeDeclarations, sanitizeClassList, SNAPSHOT_HOST_CLASS, SNAPSHOT_PEER_ATTRIBUTE, getShownFolderTab, HELD_LIST} from '@lib/bootSnapshot/sanitize';
import type {BootSnapshotApi} from '@lib/bootSnapshot';
import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import {isExpectedAsAnother, isOpenedFromTMe, readExpectedAccount} from '@lib/accounts/redirectedStart';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getKeptFlags, isBootSnapshotOn, isFlagOnWith, readSandboxParams} from '@config/flags';
import {readBootTheme} from '@helpers/bootTheme';
import withTimeout from '@helpers/schedulers/withTimeout';
import toViewportUnit from '@helpers/dom/toViewportUnit';
import roundToHundredths from '@helpers/number/roundToHundredths';
import {isPeerIdText} from '@appManagers/utils/peers/isUser';
import getChatRoutePeer from '@lib/getChatRoutePeer';
import {AUTH_FLOW_ROOT_ID} from '@lib/bootSnapshot/pageMarks';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';

// * a page served without a build's entry files (the dev server): the server's start, given by the plugin
declare const BOOT_SNAPSHOT_DEV_VERSION: string;

const SAFETY_TIMEOUT = 10000;
const REVEAL_TIMEOUT = 800;
const AVATARS_TIMEOUT = 1000;
// * an avatar's photo, not its preview
const PHOTO = '.avatar-photo:not(.avatar-photo-thumbnail)';

const getVersion = () => {
  // * the build's own entry files: a snapshot of another build's markup and styles is not shown
  const script = document.querySelector('head script[type="module"][src]');
  const link = getEntryStylesheet();
  return script && link ? script.getAttribute('src') + '|' + link.getAttribute('href') : BOOT_SNAPSHOT_DEV_VERSION;
};

const getEnv = (accountNumber: ActiveAccountNumber): BootSnapshotEnv => {
  const theme = readBootTheme();
  return {
    version: api.version,
    // * the slot's record is in the clear only with no passcode: with one it is in the encrypted store
    userId: readPlainAccountUserId(accountNumber),
    ...readSnapshotLayout(),
    forcedRtl: isFlagOnWith('rtl', getKeptFlags()),
    scheme: theme?.scheme,
    background: theme?.colors?.background,
    hash: location.hash.length > 1
  };
};

/**
 * The chat the address opens, as a row's peer id: `#<peer id>` or `#/im?p=<peer id>`, at most at a message of it
 * (appImManager's routes); nothing for one it cannot tell (a username) or that opens another thing (a post, a thread,
 * stories, a community)
 */
const getAddressPeer = () => {
  const [path, query] = location.hash.split('?');
  const params = new URLSearchParams(query || '');
  const peer = getChatRoutePeer(path, params.get('p'));
  // * a peer id alone: a username's row cannot be told
  if(!peer || !isPeerIdText(peer)) return '';
  for(const key of params.keys()) {
    if(key !== 'p' && key !== 'message') return '';
  }

  return peer;
};

let storageKey: string, accountKey: string, fits: () => boolean, host: HTMLElement, shownAt: number, committedRows: number,
  removed: string, listReadyAt: number, snapshotRows: number, foldersSettled: boolean, revealed: boolean;
// * the chats whose rows the snapshot shows with their photo (`SNAPSHOT_PEER_ATTRIBUTE`)
const photoRows = new Set<string>();
const onRemoveCallbacks: ((reason: string) => void)[] = [];

// * the app has failed to start: an uncaught error, or a script or a stylesheet that did not load
const onError = (e: Event) => {
  const target = e.target as Element;
  if(e instanceof ErrorEvent || (target && (target.localName === 'script' || target.localName === 'link'))) {
    remove('error');
  }
};

// * still as it was found (`fits`), or it goes: the window resized, zoomed or turned - a snapshot laid out for the
// * window it was taken in is not left over another - or the snapshot deleted by this tab (no storage event of its own)
const recheck = () => {
  if(host && !fits()) remove('changed');
};

// * another tab turns the passcode on (its mark), deletes the snapshots (the passcode, a sign-out, a removed row) or
// * puts another account in the slot. A deletion is told by the event, not by the storage: another tab may have written
// * a fresh snapshot by the time this one hears of it, and what was deleted is still the one on the screen
const onStorage = (e: StorageEvent) => {
  if(e.key === null || isPasscodeMarked()) {
    remove('passcode');
  } else if(e.key === storageKey && e.newValue === null) {
    remove('deleted');
  } else if(e.key === storageKey || e.key === accountKey) {
    recheck();
  }
};

// * with the keyboard layer on, the keyboard's focus in the real column: the control it is on is not to be covered
const onFocusIn = (e: FocusEvent) => {
  const target = e.target as Element;
  try {
    if(target?.closest?.('#column-left') && target.matches(':focus-visible')) remove('focus');
  } catch(err) {}
};

const remove = (reason: string) => {
  if(!host || removed) return;
  removed = reason;
  window.removeEventListener('error', onError, true);
  window.removeEventListener('storage', onStorage);
  window.removeEventListener('resize', recheck);
  document.removeEventListener('focusin', onFocusIn, true);
  host.remove();
  host = undefined;
  try {
    performance.mark('boot-snapshot:removed', {detail: reason});
  } catch(err) {}

  onRemoveCallbacks.splice(0).forEach((callback) => {
    try {
      callback(reason);
    } catch(err) {
      console.error(err);
    }
  });
};

// * the real list is painted in this frame: its page shown and opaque, its tabs in, a first row with a name
const isRealListReady = () => {
  const page = document.getElementById('page-chats');
  if(!page || page.style.display === 'none') return false;
  const columns = document.getElementById('main-columns');
  // * read only once nothing holds it transparent: a style read in between would start its fade
  if(columns && (columns.style.opacity === '0' || getComputedStyle(columns).opacity !== '1')) return false;
  // * the folders' strip it shows, shown: no list moves down under it after - while the folders are still coming; once
  // * they are in, a strip not shown is one the page does not use (the folders at the side, or none of one's own)
  if(host.hasAttribute('data-tabs') && !foldersSettled && !getShownFolderTab(page.querySelector('#column-left'))) return false;
  // * nor while a skeleton of a loading list is over it, fading out
  if(page.querySelector('#column-left .dialogs-placeholder-canvas')) return false;
  // * nor while the list is held unseen: the folders' tabs, or the folder the start shows, not in yet
  if(page.querySelector(HELD_LIST)) return false;
  if(!committedRows) return true;
  // * the rows of the list on the screen: another folder's, put away as the start opened its own, are not
  const rows = Array.from(page.querySelectorAll<HTMLElement>('#column-left .chatlist-chat')).filter((row) => {
    return row.checkVisibility({opacityProperty: true, visibilityProperty: true});
  });
  // * a chat's row with its name (the archive's has none of its own)
  if(!rows.some((row) => row.querySelector('.user-title')?.textContent.trim())) {
    return false;
  }

  // * the rows come with their avatars' small previews when the photos take a while: the photos the snapshot has are
  // * waited for a moment more, not to be seen go blurred
  listReadyAt ||= performance.now();
  if(performance.now() - listReadyAt >= AVATARS_TIMEOUT) return true;
  for(let i = 0, length = Math.min(rows.length, snapshotRows); i < length; ++i) {
    const row = rows[i];
    // * a preview stays until its photo has faded in over it
    if(row.querySelector('.avatar-photo-thumbnail, .avatar-photo.fade-in')) return false;
    // * nor are initials put in place of a photo the snapshot shows: they stand in while it loads, with no preview of
    // * its own to draw first
    if(photoRows.has(row.dataset.peerId) && !row.querySelector(PHOTO)) return false;
  }

  return true;
};

const tick = () => {
  if(!host) return;
  if(performance.now() - shownAt > SAFETY_TIMEOUT) return remove('timeout');
  // * the app went elsewhere: the sign-in, a screen of its own
  if(document.getElementById(AUTH_FLOW_ROOT_ID) || document.body.classList.contains('deactivated')) {
    return remove('abort');
  }

  if(committedRows !== undefined && isRealListReady()) return remove('handoff');
  requestAnimationFrame(tick);
};

const show = (record: BootSnapshotRecord, accountNumber: ActiveAccountNumber, value: string) => {
  const rect = record.rect || {} as BootSnapshotRecord['rect'];
  if(![rect.x, rect.y, rect.width, rect.bottom].every(isFinite)) return;
  const px = (value: number) => roundToHundredths(value) + 'px';
  const pageChats = document.getElementById('page-chats');
  const mainColumns = document.getElementById('main-columns');
  if(!pageChats || !mainColumns) return;

  host = document.createElement('div');
  host.className = SNAPSHOT_HOST_CLASS;
  accountKey = getAccountKey(accountNumber);
  // * still what it was found to be: the slot's record in the clear and the same user's, the window laid out as it was
  // * taken in, no passcode marked, and the snapshot the one read - until it is revealed; once it is, one written over
  // * it by another tab is as good
  fits = () => !!host && !checkBootSnapshot(record, getEnv(accountNumber)) && !isPasscodeMarked() &&
    (!revealed ? readStoredText(storageKey) === value : !!readStoredText(storageKey));
  host.setAttribute('aria-hidden', 'true');
  // * unseen until revealed, the whole of it: transparent, which nothing inside can undo (a `visibility: visible` of the
  // * copy's - the stories' strip has one - undoes a `visibility: hidden` above it), and letting presses through
  host.style.cssText = 'position: fixed; left: ' + px(rect.x) + '; top: ' + px(rect.y) + '; width: ' + px(rect.width) +
    '; bottom: ' + px(rect.bottom) + '; overflow: hidden; contain: strict; z-index: 100; opacity: 0; pointer-events: none';
  record.tabs && host.setAttribute('data-tabs', '');
  // * in a shadow tree of its own: the copy keeps the ids the stylesheets select (the column's, its ancestors'), which
  // * the app's own elements carry too, and an id is the document's once. The tree has the page's stylesheets linked
  // * inside, the drawings the column refers to (`<use href="#…">`, `url(#…)`), and the snapshot's own rules under a
  // * `.boot-snapshot` of its own; custom properties come down from the page's root
  const shadow = host.attachShadow({mode: 'open'});
  const scope = document.createElement('div');
  scope.className = SNAPSHOT_HOST_CLASS;

  // * the column's ancestors as the page has them, for every selector to match as it does there: the root's classes,
  // * direction, language and variables (the theme, the columns' widths), the body's classes, the page's own wrappers
  const root = document.createElement('html');
  root.className = sanitizeClassList(record.htmlClass);
  root.setAttribute('dir', record.dir === 'rtl' ? 'rtl' : 'ltr');
  /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(record.lang) && root.setAttribute('lang', record.lang);
  root.setAttribute('style', sanitizeDeclarations(String(record.htmlStyle || ''), true));
  root.style.setProperty('--vh', toViewportUnit(innerHeight) + 'px');
  root.style.position = 'absolute';
  root.style.left = px(-rect.x);
  root.style.top = px(-rect.y);
  root.style.width = innerWidth + 'px';
  root.style.height = innerHeight + 'px';
  root.inert = true;
  const body = document.createElement('body');
  body.className = sanitizeClassList(record.bodyClass);
  const page = pageChats.cloneNode(false) as HTMLElement;
  page.style.display = '';
  const columns = mainColumns.cloneNode(false) as HTMLElement;
  columns.appendChild(sanitizeSnapshot(record.html, document));
  // * the row of the chat open when it was taken stays marked only if the address opens that chat again: none is open at
  // * the start without an address of one, and an address of another is not to show this one's
  const addressPeer = getAddressPeer();
  columns.querySelectorAll('.chatlist-chat.active').forEach((row) => {
    if(!addressPeer || row.getAttribute(SNAPSHOT_PEER_ATTRIBUTE) !== addressPeer) row.classList.remove('active');
  });

  const snapshotRowElements = columns.querySelectorAll('.chatlist-chat');
  snapshotRows = snapshotRowElements.length;
  snapshotRowElements.forEach((row) => {
    row.querySelector(PHOTO) && photoRows.add(row.getAttribute(SNAPSHOT_PEER_ATTRIBUTE));
  });
  page.appendChild(columns);
  body.appendChild(page);
  root.appendChild(body);
  scope.appendChild(root);

  // * the page's styles, and those of the column the page has not loaded yet (from the service worker's cache), its
  // * fonts and pictures: it is shown with all of them, or without what has not come in time
  const waits: Promise<any>[] = [], hrefs = new Set<string>();
  const addSheet = (href: string, media?: string) => {
    if(hrefs.has(href)) return;
    hrefs.add(href);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    media && (link.media = media);
    waits.push(new Promise((resolve) => {
      link.onload = link.onerror = resolve;
    }));
    shadow.appendChild(link);
  };
  document.querySelectorAll<HTMLLinkElement>('head link[rel="stylesheet"][href]').forEach((link) => {
    addSheet(link.href, link.getAttribute('media'));
  });
  (Array.isArray(record.sheets) ? record.sheets : []).forEach((path) => {
    if(typeof(path) !== 'string' || !/^\/[A-Za-z0-9_./-]{1,300}\.css$/.test(path) || /\.\.|\/\//.test(path)) return;
    addSheet(location.origin + path);
  });
  const defs = document.getElementById('svg-defs');
  defs?.parentNode && shadow.appendChild(defs.parentNode.cloneNode(true));
  shadow.appendChild(scope);
  (Array.isArray(record.fonts) ? record.fonts : []).forEach((font) => {
    if(document.fonts && typeof(font) === 'string' && /^[1-9]00 \d{1,3}px ["']?[A-Za-z0-9 _-]{1,60}["']?$/.test(font)) {
      waits.push(document.fonts.load(font).catch(() => {}));
    }
  });
  shadow.querySelectorAll('img').forEach((img) => {
    img.decode && waits.push(img.decode().catch(() => {}));
  });

  const script = document.currentScript;
  script.parentNode.insertBefore(host, script);
  shownAt = performance.now();
  window.addEventListener('error', onError, true);
  window.addEventListener('storage', onStorage);
  window.addEventListener('resize', recheck);
  isFlagOnWith('a11y', getKeptFlags()) && document.addEventListener('focusin', onFocusIn, true);
  const reveal = (passcodeChanging: boolean) => {
    if(passcodeChanging) return remove('passcode');
    if(!host || revealed) return;
    // * asked again in the moment it is revealed: whatever changed while it waited
    if(!fits()) return remove('changed');
    revealed = true;
    host.style.opacity = host.style.pointerEvents = '';
    try {
      performance.mark('boot-snapshot:shown');
    } catch(err) {}
  };
  // * what it waits for, for a while; then whether the passcode is changing, for as long as it takes
  withTimeout(Promise.all(waits), REVEAL_TIMEOUT).then(isPasscodeChanging).then(reveal);
  requestAnimationFrame(tick);
};

const api: BootSnapshotApi = {
  version: getVersion(),
  // * seen: revealed and not gone. One still transparent, waiting for its styles, pictures or the locks, leaves the
  // * column blank - the list's skeleton is not held off by it (`onRemove` is told of it all the same)
  isShown: () => !!host && !!revealed,
  committed: (rows) => {
    committedRows = rows;
  },
  foldersSettled: () => {
    foldersSettled = true;
  },
  remove,
  recheck,
  onRemove: (callback) => {
    if(!host) return;
    onRemoveCallbacks.push(callback);
  }
};

// * a start that goes on as another slot's before it shows anything: another account's list is not painted for it
const isRedirectedStart = (accountNumber: ActiveAccountNumber, userId: string) => {
  if(isOpenedFromTMe()) return true;
  return isExpectedAsAnother(readExpectedAccount(), accountNumber, userId);
};

try {
  Object.defineProperty(window, 'tgBootSnapshot', {value: Object.freeze(api)});
  const sandbox = readSandboxParams(location.search);
  // * (nor a PDF in a tab of its own, which is no chat list: @config/pdfTabPage)
  if(isBootSnapshotOn(getKeptFlags()) && !sandbox.popups && !sandbox.widgets && !IS_PDF_TAB_PAGE) {
    const accountNumber = getCurrentAccountFromURL(location.href);
    const key = storageKey = getBootSnapshotKey(accountNumber);
    const value = readStoredText(key);
    if(value) {
      const record = parseStoredJSON<BootSnapshotRecord>(value);
      const env = getEnv(accountNumber);
      const reason = checkBootSnapshot(record, env);
      // * of another build, account or sign-in (signed out, a passcode on: the record is not in the clear): it goes
      if(reason === 'format' || reason === 'version' || reason === 'account') {
        deleteBootSnapshots([accountNumber]);
      } else if(!reason && !isPasscodeMarked() && !isRedirectedStart(accountNumber, env.userId)) {
        show(record, accountNumber, value);
      }
    }
  }
} catch(err) {
  host?.remove();
  host = undefined;
}
