/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** What tinyasr can be given, as the server lists it. Read in the page and in the engine worker: nothing here may reach for the DOM, the managers or the dev server's hot updates. */

export const TINYASR_VAD = 'silero-vad';
export const TINYASR_LID = 'tinylid';
export type TinyAsrHelperId = typeof TINYASR_VAD | typeof TINYASR_LID;
const TINYASR_PARA = 'tinypar';
const NOT_PACKS = [TINYASR_VAD, TINYASR_LID, TINYASR_PARA];

export type TinyAsrCatalogEntry = {
  documentId: string,
  languages: string[],
  bytes: number,
  version: number
};

export type TinyAsrFile = TinyAsrCatalogEntry & {
  id: string
};

export type TinyAsrModel = TinyAsrFile & {
  bases: string[]
};

// Norwegian: the pack names 'no-Bokmal' and 'no-Nynorsk', a locale says nb, nn or no; neither Android nor iOS maps them. Here nb and nn are the two variants and 'no' defaults to the first (Bokmål).
const LANGUAGE_ALIASES: {[code: string]: string} = {nb: 'no', nn: 'no'};
const VARIANT_ALIASES: {[code: string]: string} = {nb: 'no-Bokmal', nn: 'no-Nynorsk'};

export function getBaseLanguage(lang: string) {
  const base = (lang || '').split(/[-_]/)[0].toLowerCase();
  return LANGUAGE_ALIASES[base] || base;
}

export function toPackTag(tag: string) {
  const [code, ...subtags] = (tag || '').split(/[-_]/);
  const alias = VARIANT_ALIASES[code.toLowerCase()];
  if(alias) return alias;
  const script = subtags.find((subtag) => /^[a-z]{4}$/i.test(subtag));
  return script ? `${code}-${script}` : tag;
}

const sameTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The engine worker has no catalog and recovers a pack's language tags from this id.
export function getLineId(tags: string[]) {
  return tags.join(tags.some((tag) => tag.includes('-')) ? '+' : '-');
}

export function getLineLanguages(id: string) {
  if(id.includes('+')) return id.split('+');
  const parts = id.split('-');
  return parts.every((part) => /^[a-z]{2,3}$/.test(part)) ? parts : [id];
}

export function servesBase(model: Pick<TinyAsrModel, 'languages'>, base: string) {
  return model.languages.some((tag) => getBaseLanguage(tag) === base);
}

export const getBases = (tags: string[]) => [...new Set(tags.map(getBaseLanguage))];

function getQuality(model: Pick<TinyAsrModel, 'languages'>, base: string) {
  const variants = model.languages.filter((tag) => getBaseLanguage(tag) === base);
  return variants.length * 2 + (variants.some((tag) => tag.includes('-')) ? 1 : 0);
}

/** Leaves out a pack none of whose languages is its own best, and one another pack holds whole, as Android does (DictationAsr.rebuildModels). */
function dropSuperseded<T extends Pick<TinyAsrModel, 'languages'>>(models: T[]) {
  const out = models.slice();
  for(let changed = true; changed;) {
    changed = false;
    for(const model of out) {
      const bases = getBases(model.languages);
      let covered = true, worse = false;
      for(const base of bases) {
        const quality = getQuality(model, base);
        const best = Math.max(0, ...out.filter((other) => other !== model).map((other) => getQuality(other, base)));
        if(best < quality || !best) {
          covered = false;
          break;
        }

        worse ||= best > quality;
      }

      for(const other of out) {
        if(worse || other === model || getBases(other.languages).length <= bases.length) continue;
        if(bases.every((base) => getQuality(other, base) >= getQuality(model, base))) covered = worse = true;
      }

      if(covered && worse) {
        out.splice(out.indexOf(model), 1);
        changed = true;
        break;
      }
    }
  }

  return out;
}

export type TinyAsrCatalog = {
  models: TinyAsrModel[],
  vad?: TinyAsrFile,
  lid?: TinyAsrFile
};

export function buildTinyAsrCatalog(entries: TinyAsrCatalogEntry[], libraryVersion: number): TinyAsrCatalog {
  const usable = entries.filter((entry) => entry.languages?.length && entry.documentId && !(entry.version > libraryVersion));
  const helper = (id: TinyAsrHelperId): TinyAsrFile => {
    const entry = usable.find((entry) => entry.languages.includes(id));
    return entry && {...entry, id};
  };

  const packs: TinyAsrModel[] = [];
  for(const entry of usable) {
    if(entry.languages.some((lang) => NOT_PACKS.includes(lang))) continue;
    const id = getLineId(entry.languages);
    if(!packs.some((pack) => pack.id === id)) packs.push({...entry, id, bases: []});
  }

  const models = dropSuperseded(packs);
  for(const base of new Set(models.flatMap((model) => getBases(model.languages)))) {
    let best: TinyAsrModel, bestQuality = 0;
    for(const model of models) {
      const quality = getQuality(model, base);
      if(quality > bestQuality) [best, bestQuality] = [model, quality];
    }

    best.bases.push(base);
  }

  return {models, vad: helper(TINYASR_VAD), lid: helper(TINYASR_LID)};
}

let catalog: TinyAsrCatalog = {models: []};

export function setTinyAsrCatalog(entries: TinyAsrCatalogEntry[], libraryVersion: number) {
  catalog = buildTinyAsrCatalog(entries, libraryVersion);
}

export function getTinyAsrModels() {
  return catalog.models;
}

export function filterInstalledModels<T extends Pick<TinyAsrModel, 'id'>>(models: T[], installed: string[]) {
  return models.filter((model) => installed.includes(model.id));
}

export function getTinyAsrHelper(id: TinyAsrHelperId) {
  return id === TINYASR_VAD ? catalog.vad : catalog.lid;
}

export function hasTinyAsrModels() {
  return !!catalog.models.length && !!catalog.vad;
}

export function getTinyAsrModelById(modelId: string) {
  return catalog.models.find((model) => model.id === modelId);
}

export function getTinyAsrBases() {
  return catalog.models.flatMap((model) => model.bases);
}

function getBaseModel(base: string) {
  return base ? catalog.models.find((model) => model.bases.includes(base)) : undefined;
}

function getUsualScript(tag: string) {
  try {
    return new Intl.Locale(tag).maximize().script;
  } catch{}
}

const findScriptTag = (tags: string[], script: string) => tags.find((tag) => {
  const subtags = tag.split(/[-_]/);
  return subtags.length === 2 && sameTag(subtags[1], script);
});

export function getLocaleVariant(variants: string[], locale: string) {
  const script = getUsualScript(locale);
  return script ? findScriptTag(variants, script) : undefined;
}

function orderVariants(languages: string[], base: string) {
  const tags = languages.filter((tag) => getBaseLanguage(tag) === base);
  const usual = tags.length > 1 && getLocaleVariant(tags, base);
  return usual ? [usual, ...tags.filter((tag) => tag !== usual)] : tags;
}

export function getTinyAsrVariants(base: string) {
  base = getBaseLanguage(base);
  const model = getBaseModel(base);
  return model ? orderVariants(model.languages, base) : [];
}

export function getTinyAsrModel(langOrTag: string) {
  if(!langOrTag) return;
  const packTag = toPackTag(langOrTag);
  return catalog.models.find((model) => model.languages.some((tag) => sameTag(tag, langOrTag) || sameTag(tag, packTag))) ||
    getBaseModel(getBaseLanguage(langOrTag));
}

/** Never empty: with nothing left, the model's first language (an empty list would let tinyasr try every language of the model). */
export function resolveModelLanguages(modelLanguages: string[], requested: string[]) {
  const out: string[] = [];
  for(const lang of requested) {
    const tag = modelLanguages.find((tag) => sameTag(tag, lang)) ||
      modelLanguages.find((tag) => sameTag(tag, toPackTag(lang))) ||
      getLocaleVariant(modelLanguages.filter((tag) => getBaseLanguage(tag) === getBaseLanguage(lang)), lang) ||
      orderVariants(modelLanguages, getBaseLanguage(lang))[0];
    if(tag && !out.includes(tag)) out.push(tag);
  }

  if(!out.length && modelLanguages.length) out.push(modelLanguages[0]);
  return out;
}
