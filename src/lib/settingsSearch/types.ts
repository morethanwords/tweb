import type {LangPackKey} from '@lib/langPack';

export type SettingsSearchEntryKind = 'row' | 'toggle' | 'option' | 'menu' | 'subsection';

export type GeneratedSettingsSection = {
  id: string,
  parentId?: string,
  titleLangKey?: LangPackKey,
  icon?: Icon,
  aliasLangKeys?: LangPackKey[]
};

export type GeneratedSettingsEntry = {
  id: string,
  sectionId: string,
  kind: SettingsSearchEntryKind,
  titleLangKey: LangPackKey
};

/** The build-time index: identifiers only, titles and keywords come from the active language pack at runtime. */
/** One `tg://settings/<path>` address and what it opens. */
export type GeneratedSettingsLink = {
  path: string,
  sectionId: string,
  highlight?: LangPackKey
};

export type GeneratedSettingsSearchData = {
  sections: GeneratedSettingsSection[],
  entries: GeneratedSettingsEntry[],
  links: GeneratedSettingsLink[]
};

export type SettingsSearchResult = {
  entry: GeneratedSettingsEntry,
  path: string
};
