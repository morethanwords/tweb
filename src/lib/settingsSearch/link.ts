import type {LangPackKey} from '@lib/langPack';
import {getLinks, settingsSearchVersion} from './registry';
import type {GeneratedSettingsLink} from './types';
import type {SettingsSearchItem} from './index';

const PREFIX = 'tg://settings';

let byTarget: Map<string, GeneratedSettingsLink>;
let indexedVersion = -1;
const targetKey = (sectionId: string, highlight?: LangPackKey) => sectionId + ':' + (highlight || '');

const index = () => {
  const version = settingsSearchVersion();
  if(!byTarget || indexedVersion !== version) {
    indexedVersion = version;
    byTarget = new Map();
    for(const link of getLinks()) {
      const key = targetKey(link.sectionId, link.highlight);
      const known = byTarget.get(key);
      if(!known || known.path.length > link.path.length) byTarget.set(key, link);
    }
  }

  return byTarget;
};

export function getSettingsLink(item: SettingsSearchItem) {
  const exact = index().get(targetKey(item.sectionId, item.anchorLangKey));
  if(exact) return PREFIX + (exact.path ? '/' + exact.path : '');

  // Like tdesktop, address rows without their own deep link through the section's path and `?highlight=<key>`.
  const section = index().get(targetKey(item.sectionId));
  if(!section) return;

  return PREFIX + (section.path ? '/' + section.path : '') +
    (item.anchorLangKey ? '?highlight=' + encodeURIComponent(item.anchorLangKey) : '');
}

export const findSettingsLink = (path: string) => getLinks().find((link) => link.path === path);
