import {describe, expect, test} from 'vitest';
import {deserializeGroupCallMessage, serializeGroupCallMessage} from '@lib/calls/e2e/groupCallMessage';
import type {MessageEntity} from '@layer';

// A conference's messages are JSON inside the encryption, the same in every official client: `random_id` and
// `document_id` are strings (iOS writes `random_id` as a number, and leaves `entities` out when there are none).

const LAYER = 200;
const encode = (value: unknown) => new TextEncoder().encode(typeof(value) === 'string' ? value : JSON.stringify(value));
const envelope = (message: object, extra: object = {}) => ({_: 'groupCallMessage', random_id: '5', message, ...extra});
const read = (value: unknown) => deserializeGroupCallMessage(encode(value), LAYER);

describe('conference message JSON', () => {
  test('is written as the official clients write it', () => {
    const bytes = serializeGroupCallMessage('123456789012345678', {
      _: 'textWithEntities',
      text: 'Привет 👋',
      entities: [
        {_: 'messageEntityBold', offset: 0, length: 6},
        {_: 'messageEntityCustomEmoji', offset: 7, length: 2, document_id: '5368324170671202286'},
        {_: 'messageEntityUrl', offset: 0, length: 6}
      ]
    });
    expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual({
      _: 'groupCallMessage',
      random_id: '123456789012345678',
      message: {
        _: 'textWithEntities',
        text: 'Привет 👋',
        entities: [
          {_: 'messageEntityBold', offset: 0, length: 6},
          {_: 'messageEntityCustomEmoji', offset: 7, length: 2, document_id: '5368324170671202286'}
        ]
      }
    });
  });

  test('is not written longer than the others read', () => {
    const entities = Array.from({length: 90}, (_, index): MessageEntity => (
      {_: 'messageEntityCustomEmoji', offset: index * 2, length: 2, document_id: '5368324170671202286'}
    ));
    expect(() => serializeGroupCallMessage('5', {_: 'textWithEntities', text: '👋'.repeat(90), entities})).toThrow();
  });

  test('reads what iOS writes: a number for the random id, no entities', () => {
    expect(read('{"_":"groupCallMessage","random_id":-7,"message":{"_":"textWithEntities","text":"hi"}}')).toEqual({
      randomId: '-7',
      message: {_: 'textWithEntities', text: 'hi', entities: []}
    });
  });

  test('drops the entities it does not know and those outside the text', () => {
    const entities = [
      {_: 'messageEntityItalic', offset: 0, length: 2},
      {_: 'messageEntityItalic', offset: 1, length: 2},
      {_: 'messageEntityItalic', offset: -1, length: 1},
      {_: 'messageEntityTextUrl', offset: 0, length: 2, url: 'https://example.com'},
      {_: 'messageEntityCustomEmoji', offset: 0, length: 2},
      {_: 'messageEntityBold', offset: 0, length: 1, _min_layer: LAYER + 1},
      null
    ];
    expect(read(envelope({_: 'textWithEntities', text: 'ab', entities}))?.message.entities)
    .toEqual<MessageEntity[]>([{_: 'messageEntityItalic', offset: 0, length: 2}]);
  });

  test('takes nothing that is not such a message', () => {
    const text = {_: 'textWithEntities', text: 'ab', entities: [] as unknown[]};
    expect(read(envelope(text))).toBeTruthy();
    expect(read('not json')).toBeUndefined();
    expect(read('null')).toBeUndefined();
    expect(read(envelope(text, {random_id: '0'}))).toBeUndefined();
    expect(read(envelope(text, {random_id: undefined}))).toBeUndefined();
    expect(read(envelope(text, {_: 'somethingElse'}))).toBeUndefined();
    expect(read(envelope(text, {_min_layer: LAYER + 1}))).toBeUndefined();
    expect(read(envelope(text, {_min_layer: LAYER}))).toBeTruthy();
    expect(read(envelope({...text, text: 5}))).toBeUndefined();
    expect(read(envelope({...text, text: 'a'.repeat(9000)}))).toBeUndefined();
  });
});
