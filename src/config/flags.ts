/*
 * What a flag of the app is on by, read without anything else of the app: Modes is made of these (./modes.ts), and so
 * are the scripts index.html runs before any module (lib/bootSnapshot's reader).
 */

import {readStoredJSON} from '@helpers/storedChoice';

/*
 * Raw localStorage on purpose: Modes is made of the kept flags while modules are still being evaluated. A worker has none,
 * so its page hands them over in the worker's URL (makeWorkerURL).
 */

export const KEPT_FLAGS_KEY = 'experimental_flags';

export const KEPT_FLAGS = [
  'debug',
  'logs',
  'a11y',
  'rtl',
  'noSharedWorker',
  'noServiceWorker',
  'noWorker',
  'noOffscreenCanvas',
  'noObjectUrlRevoke',
  'noPfs',
  'noOpusDred',
  'snapshot',
  'http',
  'noMultipleTransports',
  'forceHideNonContactLinks'
] as const;

export type KeptFlag = typeof KEPT_FLAGS[number];

export function getKeptFlags(): Set<KeptFlag> {
  const flags = readStoredJSON<unknown>(KEPT_FLAGS_KEY);
  return new Set(Array.isArray(flags) ? KEPT_FLAGS.filter((flag) => flags.includes(flag)) : []);
}

// * the parameter itself, as the URL's own parser reads it: a name that ends with a flag's (`?latest=1`), or a value
// * that holds one (`?q=debug=1`), is not it
export function isFlagInURL(flag: string) {
  return new URLSearchParams(location.search).getAll(flag).includes('1');
}

/** The `?test=1` is the tab's alone: the test servers have storage of their own. Read by the boot snapshot's reader too (scripts/inline-scripts-plugin.ts gives it the build's) */
export function isTestDcMode() {
  return isFlagInURL('test') || !!import.meta.env.VITE_TEST_DC;
}

export function readSandboxParams(search: string) {
  const params = new URLSearchParams(search);
  return {popups: params.has('popups'), widgets: params.has('widgets')};
}

export function isFlagOnWith(flag: KeptFlag, keptFlags: ReadonlySet<KeptFlag>) {
  return isFlagInURL(flag) || keptFlags.has(flag);
}

export function isBootSnapshotOn(keptFlags: ReadonlySet<KeptFlag>) {
  return isFlagOnWith('snapshot', keptFlags) && !isTestDcMode();
}
