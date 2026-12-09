/*
 * What a flag of the app is on by, read without anything else of the app: Modes is made of these (./modes.ts), and so
 * are the scripts index.html runs before any module (lib/bootSnapshot's reader).
 */

import {readStoredJSON} from '@helpers/storedChoice';

/*
 * The flags Settings → Experimental keeps on for this site, beside the ones a URL carries (`?debug=1`): every
 * tab of the origin starts with them. Raw localStorage on purpose - Modes is made of them while the modules are
 * still being evaluated, long before the app's own storage exists. A worker has no localStorage: its page hands
 * them over in the worker's URL (makeWorkerURL), the way it hands over its own URL's flags.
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

/**
 * The tab is on the test servers: the URL's `?test=1` (the tab's alone - the test servers have storage of their own, so
 * the switch is never the whole site's), or a build made for an account that lives on them (VITE_TEST_DC, from a
 * preview's seed - see vite.preview.config.ts), where no link needs `?test=1` to work. What Modes says, and the boot
 * snapshot's reader before any module (scripts/inline-scripts-plugin.ts gives it the build's)
 */
export function isTestDcMode() {
  return isFlagInURL('test') || !!import.meta.env.VITE_TEST_DC;
}

/**
 * Whether the address asks for a sandbox, as it is: `?popups=1` (the popup sandbox) or `?widgets=1` (the widget
 * sandbox) - read by the boot snapshot's reader too; whether the build has the sandboxes is config/debug's to say
 */
export function readSandboxParams(search: string) {
  const params = new URLSearchParams(search);
  return {popups: params.has('popups'), widgets: params.has('widgets')};
}

/** On by the URL (`?name=1`), or among the flags kept on for the whole site (`getKeptFlags`, as the caller read them) */
export function isFlagOnWith(flag: KeptFlag, keptFlags: ReadonlySet<KeptFlag>) {
  return isFlagInURL(flag) || keptFlags.has(flag);
}

/**
 * The chat list painted on a reload from the last session's snapshot, and kept for the next (lib/bootSnapshot): off
 * unless `?snapshot=1` or the kept flag turns it on, and never on the test servers, whose accounts are kept apart.
 * What Modes says (`Modes.snapshot`), and the snapshot's reader before any module with the kept flags as they are now
 */
export function isBootSnapshotOn(keptFlags: ReadonlySet<KeptFlag>) {
  return isFlagOnWith('snapshot', keptFlags) && !isTestDcMode();
}
