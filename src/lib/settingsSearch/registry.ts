import {createRoot, createSignal} from 'solid-js';
import type {LangPackKey} from '@lib/langPack';
import generated from './generated';
import {A11Y_ONLY_ENTRIES, NON_NAVIGABLE_SECTIONS, SEND_BY_ENTER_ENTRY, SEND_SHORTCUT_ENTRY, WALLET_ENTRIES} from './openers';
import Modes from '@config/modes';
import {IS_MOBILE} from '@environment/userAgent';
import {HAS_SEND_BY_ENTER} from '@helpers/dom/isSendShortcutPressed';
import {isWalletReleased} from '@lib/wallet/release';
import type {
  GeneratedSettingsEntry,
  GeneratedSettingsLink,
  GeneratedSettingsSearchData,
  GeneratedSettingsSection
} from './types';

export const ROOT_SECTION_ID = 'AppSettingsTab';

const [version, setVersion] = createRoot(() => createSignal(0));
export const settingsSearchVersion = version;
export const bumpSettingsSearchVersion = () => setVersion((value) => value + 1);

let allSections = new Map<string, GeneratedSettingsSection>();
let sections = new Map<string, GeneratedSettingsSection>();
let entries: GeneratedSettingsEntry[] = [];
let links: GeneratedSettingsLink[] = [];

const chainOf = (sectionId: string) => {
  const chain: string[] = [];
  for(let current: string | undefined = sectionId; current; current = allSections.get(current)?.parentId) {
    if(chain.includes(current)) break;
    chain.unshift(current);
  }
  return chain;
};

const isReachable = (sectionId: string) => chainOf(sectionId).every((id) => !NON_NAVIGABLE_SECTIONS.has(id));

const load = (data: GeneratedSettingsSearchData) => {
  allSections = new Map(data.sections.map((section) => [section.id, section]));
  sections = new Map(
    data.sections.filter((section) => isReachable(section.id)).map((section) => [section.id, section])
  );
  entries = data.entries.filter((entry) => sections.has(entry.sectionId) &&
    (Modes.a11y || !A11Y_ONLY_ENTRIES.has(entry.id)) &&
    (HAS_SEND_BY_ENTER || entry.id !== SEND_BY_ENTER_ENTRY) &&
    (!IS_MOBILE || entry.id !== SEND_SHORTCUT_ENTRY) &&
    (isWalletReleased() || !WALLET_ENTRIES.has(entry.id)));
  links = data.links.filter((link) => sections.has(link.sectionId));
};

load(generated);

if(import.meta.hot) {
  import.meta.hot.accept('./generated', (newModule) => {
    if(!newModule) return;
    load((newModule as unknown as typeof import('./generated')).default);
    bumpSettingsSearchVersion();
  });
}

export const getSections = () => sections;
export const getEntries = () => entries;
export const getLinks = () => links;
export const getSection = (sectionId: string) => sections.get(sectionId);

export const getSectionChain = (sectionId: string) => chainOf(sectionId).filter((id) => sections.has(id));

export const getSectionPathKeys = (sectionId: string, includeSelf = true) => {
  const chain = getSectionChain(sectionId);
  const path = includeSelf ? chain : chain.slice(0, -1);
  return path
  .filter((id) => id !== ROOT_SECTION_ID)
  .map((id) => sections.get(id)?.titleLangKey)
  .filter((key): key is LangPackKey => Boolean(key));
};

export const getSectionDepth = (sectionId: string) => getSectionChain(sectionId).length;

