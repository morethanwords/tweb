import SearchIndex from '@lib/searchIndex';
import I18n, {LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';
import {
  bumpSettingsSearchVersion,
  getEntries,
  getSectionChain,
  getSectionDepth,
  getSectionPathKeys,
  getSections,
  ROOT_SECTION_ID,
  settingsSearchVersion
} from './registry';
import {isSectionAvailable, loadSectionConditions} from './openers';
import type {SettingsSearchEntryKind} from './types';

/** A row titled `K` picks up `K.SearchKeywords` from the language pack (comma or newline separated), so keywords are translatable without a rebuild. */
const KEYWORDS_SUFFIX = '.SearchKeywords';
// * translators part them by the comma of their script; Chinese and Japanese put no space after it to tell the words apart by
const KEYWORDS_SEPARATOR = /[,，、،\n]/;

export type SettingsSearchItem = {
  id: string,
  sectionId: string,
  titleLangKey: LangPackKey,
  anchorLangKey?: LangPackKey,
  kind: SettingsSearchEntryKind | 'section',
  categoryLangKey?: LangPackKey,
  categoryIcon?: Icon,
  pathKeys: LangPackKey[]
};

let items: Map<string, SettingsSearchItem>;
let index: SearchIndex<string>;
let titles: Map<string, string>;

// `I18n.format` echoes the key back when the pack has no string, and some strings legitimately read like their key (`Animations`): ask the pack instead of comparing.
const resolve = (key: LangPackKey) => I18n.strings.has(key) ? I18n.format(key, true) : '';

const resolveKeywords = (key: LangPackKey) => {
  const value = resolve((key + KEYWORDS_SUFFIX) as LangPackKey);
  return value ? value.split(KEYWORDS_SEPARATOR).map((keyword) => keyword.trim()).filter(Boolean) : [];
};

const getCategory = (sectionId: string) => {
  const [, category] = getSectionChain(sectionId);
  const section = category ? getSections().get(category) : undefined;
  return {categoryLangKey: section?.titleLangKey, categoryIcon: section?.icon};
};

const build = () => {
  items = new Map();
  titles = new Map();
  index = new SearchIndex<string>({clearBadChars: true, latinize: true, ignoreCase: true});

  const add = (item: SettingsSearchItem, extraKeys: LangPackKey[]) => {
    if(!item.titleLangKey) return;

    const title = resolve(item.titleLangKey);
    if(!title) return;

    items.set(item.id, item);
    titles.set(item.id, title);

    const searchable = [title, ...resolveKeywords(item.titleLangKey)];
    for(const key of extraKeys) {
      const alias = resolve(key);
      if(alias) searchable.push(alias);
      searchable.push(...resolveKeywords(key));
    }

    index.indexObjectArray(item.id, searchable);
  };

  for(const section of getSections().values()) {
    if(section.id === ROOT_SECTION_ID || !section.titleLangKey) continue;
    add({
      id: 'section:' + section.id,
      sectionId: section.id,
      titleLangKey: section.titleLangKey,
      kind: 'section',
      ...getCategory(section.id),
      pathKeys: getSectionPathKeys(section.id, false)
    }, section.aliasLangKeys || []);
  }

  const sectionLabels = new Set<string>();
  for(const section of getSections().values()) {
    for(const key of [section.titleLangKey, ...(section.aliasLangKeys || [])]) {
      if(!key) continue;
      sectionLabels.add(section.parentId + ':' + key);
      sectionLabels.add(section.id + ':' + key);
    }
  }

  // Compare localized labels because a section and the row that opens it can use different keys for the same title.
  const childLabels = new Map<string, Set<string>>();
  for(const section of getSections().values()) {
    if(!section.parentId) continue;

    let labels = childLabels.get(section.parentId);
    if(!labels) childLabels.set(section.parentId, labels = new Set());

    for(const key of [section.titleLangKey, ...(section.aliasLangKeys || [])]) {
      if(!key) continue;
      const label = resolve(key);
      if(label) labels.add(label.toLowerCase());
    }
  }

  const sameLabel = (a: string, b: string) => !!a && a.toLowerCase() === b?.toLowerCase();

  for(const entry of getEntries()) {
    if(sectionLabels.has(entry.sectionId + ':' + entry.titleLangKey)) continue;

    const title = resolve(entry.titleLangKey);

    if(title && childLabels.get(entry.sectionId)?.has(title.toLowerCase())) continue;

    const sectionTitleKey = getSections().get(entry.sectionId)?.titleLangKey;
    if(sectionTitleKey && sameLabel(title, resolve(sectionTitleKey))) continue;

    add({
      id: entry.id,
      sectionId: entry.sectionId,
      titleLangKey: entry.titleLangKey,
      anchorLangKey: entry.titleLangKey,
      kind: entry.kind,
      ...getCategory(entry.sectionId),
      pathKeys: getSectionPathKeys(entry.sectionId)
    }, []);
  }
};

const isAvailable = (item: SettingsSearchItem) =>
  (item.titleLangKey !== 'MultiAccount.AllAccounts' || hotReloadGuard.uiNotificationsManager.hasMultipleAccounts()) &&
  getSectionChain(item.sectionId).every(isSectionAvailable);

let builtVersion = -1;

const ensureBuilt = () => {
  void loadSectionConditions();
  const version = settingsSearchVersion();
  if(items && builtVersion === version) return;

  build();
  builtVersion = version;
};

hotListen(import.meta.hot, rootScope, 'language_change', bumpSettingsSearchVersion);
hotListen(import.meta.hot, rootScope, 'language_apply', bumpSettingsSearchVersion);

const scoreOf = (title: string, query: string) => {
  const lower = title.toLowerCase();
  if(lower.startsWith(query)) return 0;
  return lower.includes(query) ? 1 : 2;
};

export function searchSettings(query: string): SettingsSearchItem[] {
  ensureBuilt();

  const trimmed = query.trim();
  if(!trimmed) return [];

  const lowerCased = trimmed.toLowerCase();
  const found = [...index.search(trimmed)];

  const ranked: {item: SettingsSearchItem, title: string, score: number, isSection: number, depth: number}[] = [];
  for(const id of found) {
    const item = items.get(id);
    if(!item || !isAvailable(item)) continue;
    const title = titles.get(id) || '';
    ranked.push({
      item,
      title,
      score: scoreOf(title, lowerCased),
      isSection: item.kind === 'section' ? 0 : 1,
      depth: getSectionDepth(item.sectionId)
    });
  }

  ranked.sort((a, b) => {
    return a.score - b.score ||
      a.isSection - b.isSection ||
      a.depth - b.depth ||
      a.title.localeCompare(b.title);
  });

  const runs: Map<LangPackKey | undefined, SettingsSearchItem[]> = new Map();
  for(const {item} of ranked) {
    let run = runs.get(item.categoryLangKey);
    if(!run) runs.set(item.categoryLangKey, run = []);
    run.push(item);
  }

  return [...runs.values()]
  .map((run) => run.filter((item) => item.kind === 'section').concat(run.filter((item) => item.kind !== 'section')))
  .flat();
}

export function getSettingsSearchSuggestions(recentIds: string[]): SettingsSearchItem[] {
  ensureBuilt();
  return recentIds.map((id) => items.get(id)).filter((item): item is SettingsSearchItem => !!item && isAvailable(item));
}

export function getSettingsSearchTitle(item: SettingsSearchItem) {
  ensureBuilt();
  return titles.get(item.id) || '';
}

const PATH_SEPARATOR = ' › ';

export function getSettingsSearchPath(item: SettingsSearchItem) {
  return item.pathKeys.map(resolve).filter(Boolean).join(PATH_SEPARATOR);
}
