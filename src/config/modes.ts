/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {TransportType} from '@lib/mtproto/dcConfigurator';

import {SIM_PORT} from '@config/simulator';
import {KEPT_FLAGS, KEPT_FLAGS_KEY, getKeptFlags, isBootSnapshotOn, isFlagInURL, isFlagOnWith, isTestDcMode, type KeptFlag} from '@config/flags';

export {KEPT_FLAGS, getKeptFlags, isFlagInURL, type KeptFlag};

// * switched while the app runs, and read by the page alone: kept out of the workers' URLs, kept or from the page's
// * own, where switching one would start a second SharedWorker for the same accounts. 'spoiler2' is read by nothing
// * now (the dust is everyone's spoiler), but a tab whose address still carries it must share the others' worker;
// * 'noOpusDred' is read by the page's calls alone, 'snapshot' by the page's chat list alone
const PAGE_ONLY_FLAGS: ReadonlySet<string> = new Set(['rtl', 'memoryWatch', 'spoiler2', 'noOpusDred', 'snapshot', 'inlineVideo', 'langMarks']);

export function isPageOnlyFlag(flag: string) {
  return PAGE_ONLY_FLAGS.has(flag);
}

// * 'logs' a worker does read (its log buffer), so a page's own ?logs=1 goes on to it and it collects from its start,
// * on a worker of its own, as before; kept for the site, it is not handed over: every tab of the site keeps the same
// * and tells its workers itself (setLogBufferEnabled), which one tab's own URL flag could not
const isWorkerFlag = (flag: KeptFlag) => flag !== 'logs' && !isPageOnlyFlag(flag);

export function setKeptFlags(flags: ReadonlySet<KeptFlag>) {
  const list = KEPT_FLAGS.filter((flag) => flags.has(flag));
  try {
    if(list.length) localStorage.setItem(KEPT_FLAGS_KEY, JSON.stringify(list));
    else localStorage.removeItem(KEPT_FLAGS_KEY);
  } catch(err) {}
}

export function setKeptFlag(flag: KeptFlag, on: boolean) {
  const flags = getKeptFlags();
  if(on) flags.add(flag);
  else flags.delete(flag);
  setKeptFlags(flags);
}

export const LOADED_KEPT_FLAGS: ReadonlySet<KeptFlag> = getKeptFlags();

export function getLoadedWorkerFlags(): KeptFlag[] {
  return [...LOADED_KEPT_FLAGS].filter(isWorkerFlag);
}

export function getURLWithoutFlags(flags: Iterable<string>) {
  let url: URL | undefined;
  for(const flag of flags) {
    if(!isFlagInURL(flag)) continue;
    url ??= new URL(location.href);
    url.searchParams.delete(flag);
  }

  return url;
}

export function isFlagOn(flag: KeptFlag) {
  return isFlagOnWith(flag, LOADED_KEPT_FLAGS);
}

const Modes = {
  test: isTestDcMode(),
  debug: isFlagOn('debug'),
  logs: isFlagOn('logs'),
  forceHideNonContactLinks: !!import.meta.env.VITE_PREVIEW &&
    isFlagOn('forceHideNonContactLinks'),
  http: false,
  ssl: true,
  asServiceWorker: !!import.meta.env.VITE_MTPROTO_SW,
  transport: 'websocket' as TransportType,
  noSharedWorker: isFlagOn('noSharedWorker'),
  noServiceWorker: isFlagOn('noServiceWorker'),
  noOffscreenCanvas: isFlagOn('noOffscreenCanvas'),
  // Kill switch for the SHARED object-URL lifecycle: with it on, worker-minted
  // blob URLs are never evicted from the caches, never revoked, and pins are
  // not reported — the old leak-forever behaviour for shared media.
  noObjectUrlRevoke: isFlagOn('noObjectUrlRevoke'),
  noWorker: isFlagOn('noWorker') || !!import.meta.env.VITE_NO_WORKER,
  multipleTransports: !((import.meta.env.DEV || import.meta.env.VITE_E2E) && SIM_PORT) && !!(import.meta.env.VITE_MTPROTO_AUTO && import.meta.env.VITE_MTPROTO_HAS_HTTP && import.meta.env.VITE_MTPROTO_HAS_WS) && !isFlagOn('noMultipleTransports'),
  pfs: !isFlagOn('noPfs'),
  opusDred: !isFlagOn('noOpusDred'),
  a11y: isFlagOn('a11y'),
  rtl: isFlagOn('rtl'),
  memoryWatch: isFlagInURL('memoryWatch'),
  // * every formatted string carries invisible marks of its key, for the scans of @lib/langMarks; the URL's alone
  langMarks: !!(import.meta.env.DEV || import.meta.env.VITE_PREVIEW || import.meta.env.VITE_E2E) && isFlagInURL('langMarks'),
  snapshot: isBootSnapshotOn(LOADED_KEPT_FLAGS)
};

if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
  const httpOnly = Modes.http = !((import.meta.env.DEV || import.meta.env.VITE_E2E) && SIM_PORT) && isFlagOn('http');
  if(httpOnly) {
    Modes.multipleTransports = false;
  }
}

if(Modes.multipleTransports) {
  Modes.http = true;
}

if(Modes.http) {
  Modes.transport = 'https';
}

export default Modes;
