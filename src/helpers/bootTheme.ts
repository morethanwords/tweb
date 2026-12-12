
import {readStoredJSON} from '@helpers/storedChoice';
import isObject from '@helpers/object/isObject';

export const BOOT_THEME_KEY = 'tweb-boot-theme';
export const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)';

export type ColorScheme = 'light' | 'dark';
export type BootThemeColors = {background?: string, themeColor?: string};
export type StoredBootTheme = {scheme?: ColorScheme, system?: boolean} & {[scheme in ColorScheme]?: BootThemeColors};

export function getSystemScheme(): ColorScheme {
  return matchMedia(SYSTEM_DARK_QUERY).matches ? 'dark' : 'light';
}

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
