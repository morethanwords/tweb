import {Message, RichMessage, RichText} from '@layer';
import toggleRichMessageChecklist, {hasRichMessageChecklist} from '@appManagers/utils/richMessage/toggleChecklist';
import {ChatType, translatesOwnMessage} from '@components/chat/chatType';

const text = (value: string): RichText => ({_: 'textPlain', text: value});

function makeRichMessage(): RichMessage.richMessage {
  return {
    _: 'richMessage',
    pFlags: {},
    blocks: [{
      _: 'pageBlockDetails',
      pFlags: {open: true},
      title: text('Details'),
      blocks: [{
        _: 'pageBlockCover',
        cover: {
          _: 'pageBlockList',
          items: [{
            _: 'pageListItemBlocks',
            pFlags: {},
            blocks: [{
              _: 'pageBlockOrderedList',
              pFlags: {},
              items: [{
                _: 'pageListOrderedItemText',
                pFlags: {checkbox: true},
                text: text('Nested task')
              }]
            }]
          }]
        }
      }]
    }],
    photos: [],
    documents: []
  };
}

describe('rich message checklist paths', () => {
  test('immutably updates nested list items while treating covers as path-transparent', () => {
    const original = makeRichMessage();
    const updated = toggleRichMessageChecklist(original, [0, 0, 0, 0, 0], true);

    expect(updated).toBeTruthy();
    expect(updated).not.toBe(original);
    expect(original.blocks[0]).not.toHaveProperty(
      'blocks.0.cover.items.0.blocks.0.items.0.pFlags.checked'
    );
    expect(updated).toHaveProperty(
      'blocks.0.blocks.0.cover.items.0.blocks.0.items.0.pFlags.checked',
      true
    );
  });

  test('returns the same object for an idempotent update and rejects stale paths', () => {
    const original = makeRichMessage();
    const checked = toggleRichMessageChecklist(original, [0, 0, 0, 0, 0], true)!;

    expect(toggleRichMessageChecklist(checked, [0, 0, 0, 0, 0], true)).toBe(checked);
    expect(toggleRichMessageChecklist(checked, [0, 9], false)).toBeUndefined();
    expect(toggleRichMessageChecklist(checked, [0], false)).toBeUndefined();
  });
});

describe('a checklist to tick', () => {
  test('is found wherever a checklist\'s path reaches, and only a list item with a checkbox makes one', () => {
    expect(hasRichMessageChecklist(makeRichMessage())).toBe(true);

    const plainList = makeRichMessage();
    const deepest = (plainList.blocks[0] as any).blocks[0].cover.items[0].blocks[0].items[0];
    deepest.pFlags = {};
    expect(hasRichMessageChecklist(plainList)).toBe(false);
  });

  // * one's own checklist stays as written while the chat's translation is on: a translated one cannot be ticked
  test('keeps one\'s own message from translation; one without stays translated', () => {
    const message = (richMessage?: RichMessage.richMessage): Message.message => ({
      _: 'message',
      pFlags: {out: true},
      id: 1,
      mid: 1,
      date: 1,
      message: '',
      peer_id: {_: 'peerUser', user_id: 5},
      rich_message: richMessage
    });

    expect(translatesOwnMessage(ChatType.Chat, message(makeRichMessage()))).toBe(false);
    expect(translatesOwnMessage(ChatType.Chat, message())).toBe(true);
    expect(translatesOwnMessage(ChatType.Search, message())).toBe(false);
    expect(translatesOwnMessage(ChatType.Scheduled, message())).toBe(false);
  });
});
