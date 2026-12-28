import type {MessageEntity, TextWithEntities} from '@layer';
import {isRecord} from '@helpers/object/isObject';

const textDecoder = new TextDecoder('utf-8', {fatal: true});

// What every client reads back from an encrypted message, `messageEntityCustomEmoji` aside; tdesktop shows no others in a plain one
const SIMPLE_ENTITIES = new Set<MessageEntity['_']>([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntitySpoiler'
]);

export const isGroupCallMessageEntity = ({_}: MessageEntity) => SIMPLE_ENTITIES.has(_) || _ === 'messageEntityCustomEmoji';

// tdesktop's `group_call_message_length_limit`, for an app config that has none
export const DEFAULT_LENGTH_LIMIT = 128;

// Android takes nothing longer once decrypted.
const MAX_MESSAGE_BYTES = 8192;

const isSupported = (object: unknown, layer: number, constructor?: string): object is Record<string, unknown> => {
  return isRecord(object) &&
    (constructor === undefined || object._ === constructor) &&
    !(Number(object._min_layer) > layer);
};

// iOS writes an int64 as a JSON number, the others as a string: past 2^53 it comes rounded, the same way for every copy.
const readLong = (value: unknown) => {
  if(typeof(value) === 'number' && Number.isFinite(value)) return BigInt(Math.round(value)).toString();
  return typeof(value) === 'string' && /^-?\d{1,20}$/.test(value) ? value : undefined;
};

function readEntity(entity: unknown, text: string, layer: number): MessageEntity | undefined {
  if(!isSupported(entity, layer)) return;
  const offset = Number(entity.offset), length = Number(entity.length);
  if(!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length <= 0 || offset + length > text.length) {
    return;
  }

  if(entity._ === 'messageEntityCustomEmoji') {
    const documentId = readLong(entity.document_id);
    return documentId && documentId !== '0' ?
      {_: 'messageEntityCustomEmoji', offset, length, document_id: documentId} :
      undefined;
  }

  if(SIMPLE_ENTITIES.has(entity._ as MessageEntity['_'])) {
    return {_: entity._, offset, length} as MessageEntity;
  }
}

/** A conference's text message before encryption: the JSON the official clients read (tdesktop's SerializeMessage). */
export function serializeGroupCallMessage(randomId: string, {text, entities}: TextWithEntities): Uint8Array {
  const bytes = new TextEncoder().encode(JSON.stringify({
    _: 'groupCallMessage',
    random_id: randomId,
    message: {
      _: 'textWithEntities',
      text,
      entities: (entities || []).map((entity) => readEntity(entity, text, Infinity)).filter(Boolean)
    }
  }));
  if(bytes.length > MAX_MESSAGE_BYTES) throw new Error('The message is too long to be read');
  return bytes;
}

/** Nothing for bytes that are no message a client of this `layer` can read. */
export function deserializeGroupCallMessage(
  bytes: Uint8Array,
  layer: number
): {randomId: string, message: TextWithEntities} | undefined {
  if(bytes.length > MAX_MESSAGE_BYTES) return;
  let json: unknown;
  try {
    json = JSON.parse(textDecoder.decode(bytes));
  } catch{
    return;
  }

  if(!isSupported(json, layer, 'groupCallMessage')) return;
  const randomId = readLong(json.random_id);
  const {message} = json;
  if(!randomId || randomId === '0' || !isSupported(message, layer, 'textWithEntities') || typeof(message.text) !== 'string') {
    return;
  }

  const {text} = message;
  const entities = Array.isArray(message.entities) ? message.entities : [];
  return {
    randomId,
    message: {
      _: 'textWithEntities',
      text,
      entities: entities.map((entity) => readEntity(entity, text, layer)).filter((entity): entity is MessageEntity => !!entity)
    }
  };
}
