/*
 * Inlined into index.html as a classic script before any module (scripts/inline-scripts-plugin.ts), so it imports only
 * what runs there. Nothing is revealed until the passcode locks have answered (./common.ts); `fits` is asked again
 * right before it is revealed.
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

declare const BOOT_SNAPSHOT_DEV_VERSION: string;

const SAFETY_TIMEOUT = 10000;
const REVEAL_TIMEOUT = 800;
const AVATARS_TIMEOUT = 1000;
const PHOTO = '.avatar-photo:not(.avatar-photo-thumbnail)';

const getVersion = () => {
  const script = document.querySelector('head script[type="module"][src]');
  const link = getEntryStylesheet();
  return script && link ? script.getAttribute('src') + '|' + link.getAttribute('href') : BOOT_SNAPSHOT_DEV_VERSION;
};

const getEnv = (accountNumber: ActiveAccountNumber): BootSnapshotEnv => {
  const theme = readBootTheme();
  return {
    version: api.version,
    userId: readPlainAccountUserId(accountNumber),
    ...readSnapshotLayout(),
    forcedRtl: isFlagOnWith('rtl', getKeptFlags()),
    scheme: theme?.scheme,
    background: theme?.colors?.background,
    hash: location.hash.length > 1
  };
};

const getAddressPeer = () => {
  const [path, query] = location.hash.split('?');
  const params = new URLSearchParams(query || '');
  const peer = getChatRoutePeer(path, params.get('p'));
  if(!peer || !isPeerIdText(peer)) return '';
  for(const key of params.keys()) {
    if(key !== 'p' && key !== 'message') return '';
  }

  return peer;
};

let storageKey: string, accountKey: string, fits: () => boolean, host: HTMLElement, shownAt: number, committedRows: number,
  removed: string, listReadyAt: number, snapshotRows: number, foldersSettled: boolean, revealed: boolean;
const photoRows = new Set<string>();
const onRemoveCallbacks: ((reason: string) => void)[] = [];

const onError = (e: Event) => {
  const target = e.target as Element;
  if(e instanceof ErrorEvent || (target && (target.localName === 'script' || target.localName === 'link'))) {
    remove('error');
  }
};

const recheck = () => {
  if(host && !fits()) remove('changed');
};

// * a deletion is told by the event, not by the storage: another tab may already have written a fresh snapshot, and the one on the screen is still the deleted one
const onStorage = (e: StorageEvent) => {
  if(e.key === null || isPasscodeMarked()) {
    remove('passcode');
  } else if(e.key === storageKey && e.newValue === null) {
    remove('deleted');
  } else if(e.key === storageKey || e.key === accountKey) {
    recheck();
  }
};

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

const isRealListReady = () => {
  const page = document.getElementById('page-chats');
  if(!page || page.style.display === 'none') return false;
  const columns = document.getElementById('main-columns');
  // * read only once nothing holds it transparent: a style read in between would start its fade
  if(columns && (columns.style.opacity === '0' || getComputedStyle(columns).opacity !== '1')) return false;
  // * while the folders are still coming, the strip the snapshot shows must be shown; once they are in, a strip not shown is one the page does not use
  if(host.hasAttribute('data-tabs') && !foldersSettled && !getShownFolderTab(page.querySelector('#column-left'))) return false;
  if(page.querySelector('#column-left .dialogs-placeholder-canvas')) return false;
  if(page.querySelector(HELD_LIST)) return false;
  if(!committedRows) return true;
  const rows = Array.from(page.querySelectorAll<HTMLElement>('#column-left .chatlist-chat')).filter((row) => {
    return row.checkVisibility({opacityProperty: true, visibilityProperty: true});
  });
  if(!rows.some((row) => row.querySelector('.user-title')?.textContent.trim())) {
    return false;
  }

  // * the rows come with their avatars' small previews when photos take a while: wait a moment for the photos so none is seen go blurred
  listReadyAt ||= performance.now();
  if(performance.now() - listReadyAt >= AVATARS_TIMEOUT) return true;
  for(let i = 0, length = Math.min(rows.length, snapshotRows); i < length; ++i) {
    const row = rows[i];
    // A thumbnail stays until the full photo has faded in. Wait for the fade so the handoff does not flash a blurred avatar.
    if(row.querySelector('.avatar-photo-thumbnail, .avatar-photo.fade-in')) return false;
    // * initials stand in while a photo loads, with no preview of their own to draw first
    if(photoRows.has(row.dataset.peerId) && !row.querySelector(PHOTO)) return false;
  }

  return true;
};

const tick = () => {
  if(!host) return;
  if(performance.now() - shownAt > SAFETY_TIMEOUT) return remove('timeout');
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
  // * until revealed it must be the snapshot read; once revealed, one written over it by another tab is as good
  fits = () => !!host && !checkBootSnapshot(record, getEnv(accountNumber)) && !isPasscodeMarked() &&
    (!revealed ? readStoredText(storageKey) === value : !!readStoredText(storageKey));
  host.setAttribute('aria-hidden', 'true');
  // * transparent, not `visibility: hidden`: a `visibility: visible` inside the copy (the stories' strip has one) would undo it
  host.style.cssText = 'position: fixed; left: ' + px(rect.x) + '; top: ' + px(rect.y) + '; width: ' + px(rect.width) +
    '; bottom: ' + px(rect.bottom) + '; overflow: hidden; contain: strict; z-index: 100; opacity: 0; pointer-events: none';
  record.tabs && host.setAttribute('data-tabs', '');
  // * a shadow tree: the copy keeps ids that stylesheets select and an id is the document's once; custom properties come down from the page's root
  const shadow = host.attachShadow({mode: 'open'});
  const scope = document.createElement('div');
  scope.className = SNAPSHOT_HOST_CLASS;

  // Recreate the column's ancestors so the original styles still match, including selectors that depend on direction or language.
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
  // * a chat open when it was taken stays marked only if the address opens that same chat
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
    if(!fits()) return remove('changed');
    revealed = true;
    host.style.opacity = host.style.pointerEvents = '';
    try {
      performance.mark('boot-snapshot:shown');
    } catch(err) {}
  };
  withTimeout(Promise.all(waits), REVEAL_TIMEOUT).then(isPasscodeChanging).then(reveal);
  requestAnimationFrame(tick);
};

const api: BootSnapshotApi = {
  version: getVersion(),
  // * one still transparent leaves the column blank, so it is not shown; `onRemove` is told of it all the same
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

const isRedirectedStart = (accountNumber: ActiveAccountNumber, userId: string) => {
  if(isOpenedFromTMe()) return true;
  return isExpectedAsAnother(readExpectedAccount(), accountNumber, userId);
};

try {
  Object.defineProperty(window, 'tgBootSnapshot', {value: Object.freeze(api)});
  const sandbox = readSandboxParams(location.search);
  if(isBootSnapshotOn(getKeptFlags()) && !sandbox.popups && !sandbox.widgets && !IS_PDF_TAB_PAGE) {
    const accountNumber = getCurrentAccountFromURL(location.href);
    const key = storageKey = getBootSnapshotKey(accountNumber);
    const value = readStoredText(key);
    if(value) {
      const record = parseStoredJSON<BootSnapshotRecord>(value);
      const env = getEnv(accountNumber);
      const reason = checkBootSnapshot(record, env);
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
