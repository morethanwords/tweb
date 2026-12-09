/*
 * The theme the page paints before the app is loaded, as the app kept it (themeController's `saveBootTheme`): the
 * background and the browser's colours of each scheme the app has painted, the scheme it had last and whether it
 * follows the system's. Read by the scripts index.html runs before any module (./bootTheme.inline.ts and the boot
 * snapshot's reader), and by the app.
 */

import {readStoredJSON} from '@helpers/storedChoice';
import isObject from '@helpers/object/isObject';

export const BOOT_THEME_KEY = 'tweb-boot-theme';
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

export type ColorScheme = 'light' | 'dark';
export type BootThemeColors = {background?: string, themeColor?: string};
export type StoredBootTheme = {scheme?: ColorScheme, system?: boolean} & {[scheme in ColorScheme]?: BootThemeColors};

/** The scheme the system has now */
export function getSystemScheme(): ColorScheme {
  return matchMedia(SYSTEM_DARK_QUERY).matches ? 'dark' : 'light';
}

/** The scheme the page starts with - the system's now for a theme that follows it - and its colours, if any is kept */
export function readBootTheme() {
  const stored = readStoredJSON<StoredBootTheme>(BOOT_THEME_KEY);
  if(!isObject(stored)) return;
  const scheme = stored.system ? getSystemScheme() : stored.scheme;
  const colors = scheme && stored[scheme];
  return {
    scheme,
    system: !!stored.system,
    colors: isObject(colors) ? colors : undefined
  };
}
