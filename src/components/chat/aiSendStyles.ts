import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import type {MessageEntity} from '@layer';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
import LETTER_REG_EXP from '@helpers/string/letterRegExp';
import {parseStoredJSON} from '@helpers/storedChoice';
import I18n, {LangPackKey} from '@lib/langPack';
import parseEntities from '@lib/richTextProcessor/parseEntities';

/** Kept in the account's state, by account and chat, not in the settings: those are read before the passcode is entered, so it would not encrypt them */
export type AiSendStyle = Pick<ComposeMessageWithAiArgs, 'customPrompt' | 'toneNameOrId' | 'proofRead' | 'translateTo' | 'emojify'> & {
  toneTitle?: string
};

type AiSendStyleRequestKey = Exclude<keyof AiSendStyle, 'toneTitle'>;
const REQUEST_KEYS: AiSendStyleRequestKey[] = ['customPrompt', 'toneNameOrId', 'proofRead', 'translateTo', 'emojify'];

export function getAiSendStyleOfRequest(request: ComposeMessageWithAiArgs, toneTitle?: string): AiSendStyle {
  if(!request) return;
  let style: AiSendStyle;
  for(const key of REQUEST_KEYS) {
    const value = request[key];
    if(value) (style ??= {})[key] = value as never;
  }

  if(style?.toneNameOrId && !style.customPrompt && toneTitle) style.toneTitle = toneTitle;
  return style;
}

export function isSameAiSendStyle(a: AiSendStyle, b: AiSendStyle) {
  if(!a || !b) return !a === !b;
  return REQUEST_KEYS.every((key) => (a[key] || undefined) === (b[key] || undefined));
}

/** Kept as a string: an object would be merged by the state's store, keeping the keys of the style before */
export function keepAiSendStyle(style: AiSendStyle | undefined) {
  return style ? JSON.stringify(style) : undefined;
}

export function readKeptAiSendStyle(kept: string | undefined): AiSendStyle {
  if(typeof(kept) !== 'string') return;
  return parseStoredJSON(kept);
}

export function getAiSendStyleKey(accountPeerId: PeerId, peerId: PeerId, threadId?: number) {
  return `${accountPeerId}:${getPeerThreadKey(peerId, threadId)}`;
}

// * what the parser finds that nothing rewrites, and that takes the rest of its word with it: a link (the parser stops
// * a long one short), an email, a bot command
const CUTTING_ENTITIES: Set<MessageEntity['_']> = new Set([
  'messageEntityUrl',
  'messageEntityEmail',
  'messageEntityBotCommand'
]);
// * a link the parser does not take at all: from a scheme or `www.` at a word's start, past what opens it (a bracket)
const LINK_START_REG_EXP = /^(?:[a-z][\w+.-]*:\/\/|www\.)/i;
const OPENING_REG_EXP = /^[^\p{L}\p{N}@#$]+/u;
const WORD_CHARACTER_REG_EXP = /[\p{L}\p{M}\p{N}_\u200c\u200d]/u;
const TAG_SIGNS = new Set(['@', '#', '$']);

function withoutTags(word: string) {
  let rest = '', afterWordCharacter = false, inTag = false;
  for(const character of word) {
    const isWordCharacter = WORD_CHARACTER_REG_EXP.test(character);
    if(inTag && isWordCharacter) continue;
    inTag = !afterWordCharacter && TAG_SIGNS.has(character);
    if(!inTag) rest += character;
    afterWordCharacter = isWordCharacter;
  }

  return rest;
}

/** Word by word, once over the text: in doubt a message goes as written */
export function hasTextToRewrite(text: string) {
  const trimmed = text.trim();
  if(!trimmed) return false;
  const entities = parseEntities(trimmed)
  .filter((entity) => CUTTING_ENTITIES.has(entity._))
  .sort((a, b) => a.offset - b.offset);
  if(entities[0]?._ === 'messageEntityBotCommand' && !entities[0].offset) return false;

  let rest = '', next = 0;
  for(const {0: word, index: start} of trimmed.matchAll(/\S+/g)) {
    if(LINK_START_REG_EXP.test(word.replace(OPENING_REG_EXP, ''))) continue;
    const end = start + word.length;
    while(next < entities.length && entities[next].offset + entities[next].length <= start) ++next;
    const cut = entities[next]?.offset < end ? entities[next] : undefined;
    rest += withoutTags(cut ? word.slice(0, Math.max(0, cut.offset - start)) : word) + ' ';
  }

  return LETTER_REG_EXP.test(rest);
}

export function formatAiSendStyleLabel(style: AiSendStyle): string {
  let label: string;
  if(style.customPrompt) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Prompt', true);
  } else if(style.toneNameOrId) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Style', true, [style.toneTitle || style.toneNameOrId]);
  } else if(style.translateTo) {
    const language = I18n.format(`Language.${style.translateTo}` as LangPackKey, true);
    label = I18n.format('AiEditor.ApplyOnSend.Label.Translate', true, [language]);
  } else if(style.proofRead) {
    label = I18n.format('AiEditor.ApplyOnSend.Label.Fix', true);
  }

  if(!style.emojify) return label;
  return label ?
    I18n.format('AiEditor.ApplyOnSend.Label.WithEmoji', true, [label]) :
    I18n.format('Emoji', true);
}
