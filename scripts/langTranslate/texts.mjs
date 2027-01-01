// The texts of the four clients beside each other: what makes two English texts the same, and how the slots of one
// client's translation are written in another's.
const SLOT = /%(?:\d+\$)?(?:[sd@]|\.\d+f)|\bun\d\b|\{[A-Za-z_]\w*\}/g;
const LINK = /\[[^\]]+\]\([^)]*\)/;

const slotsOf = (text) => text.match(SLOT) ?? [];
const slotNumber = (slot) => slot.match(/^(?:%(\d)\$|un(\d))/)?.slice(1).find(Boolean);

/** One text for all who say the same: slots, quotes, dots and spaces are written differently by each client. */
export const sameEnglish = (text) => text.replace(SLOT, '¤').replace(/[’‘]/g, '\'').replace(/[“”]/g, '"').replaceAll('…', '...').replace(/\s+/g, ' ').trim();

/** The same, without markup, a closing full stop and capitals: the close ones, for their wording. */
export const closeEnglish = (text) => sameEnglish(text).replace(/\*\*|__|\]\(\)|[[\]]/g, '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').toLowerCase();

export const wordsOf = (text) => text.replace(SLOT, '').split(/\s+/).filter(Boolean).length;

/** Which argument each slot takes, in the order of the text: its number or name, a bare one by its place. */
function argumentsOf(text) {
  let index = 0;
  return slotsOf(text).map((slot) => slotNumber(slot) ?? (slot.startsWith('{') ? slot : String(++index)));
}

const sorted = (list) => [...list].sort().join('\0');

/**
 * A translation of the same English from another client, with its slots written as ours: `{count}` → `%d`. Nothing where
 * it cannot be told which slot is which, or where ours are bare and the translation takes them in another order.
 */
export function convertSlots(theirEnglish, theirText, ourEnglish) {
  const theirSlots = slotsOf(theirEnglish), ourSlots = slotsOf(ourEnglish);
  if(theirSlots.length !== ourSlots.length) return;
  if(!theirSlots.length) return slotsOf(theirText).length ? undefined : theirText;

  const from = argumentsOf(theirEnglish), to = argumentsOf(theirText);
  if(sorted(from) !== sorted(to) || new Set(from).size !== from.length) return;
  const ourSlot = new Map(from.map((argument, i) => [argument, ourSlots[i]]));
  let i = 0;
  const text = theirText.replace(SLOT, () => ourSlot.get(to[i++]));
  const bare = ourSlots.filter((slot) => !slotNumber(slot));
  if(!bare.length) return text;
  if(slotsOf(text).filter((slot) => !slotNumber(slot)).join() !== bare.join()) return;
  if(bare.length > 1 && to.join() !== from.join()) return;
  // * a link with no address takes the next argument too
  if(LINK.test(ourEnglish)) return;
  return text;
}

const tidyText = (text) => text.replaceAll('...', '…').replace(/[\u00a0\u202f]/g, ' ');

/** The one spelling of an ellipsis, ordinary spaces only: the no-break ones do not wrap on a phone. */
export const tidy = (value) => typeof value === 'string' ? tidyText(value) : Object.fromEntries(Object.entries(value).map(([form, text]) => [form, tidyText(text)]));

/** A text or its plural forms, the forms in one order: what tells two values apart. */
export const identityOf = (value) => typeof value === 'string' ? value : JSON.stringify(Object.keys(value).sort().map((form) => [form, value[form]]));

/** The form that stands for a whole plural. */
export const mainText = (value) => typeof value === 'string' ? value : value.other ?? Object.values(value)[0] ?? '';

export const isPlural = (value) => typeof value !== 'string';
