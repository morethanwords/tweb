import {Message, RichMessage} from '@layer';
import {getSolidMessageBodyStructure, hasMessageTextSpoilers} from '@components/chat/bubbleParts/solidMessageShell';

const peerId = 10 as PeerId;

function rich(value: string): RichMessage {
  return {
    _: 'richMessage',
    pFlags: {},
    blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: value}}],
    photos: [],
    documents: []
  };
}

function message(overrides: Partial<Message.message> = {}): Message.message {
  return {
    _: 'message',
    id: 1,
    mid: 1,
    peer_id: {_: 'peerUser', user_id: peerId},
    peerId,
    from_id: {_: 'peerUser', user_id: peerId},
    fromId: peerId,
    pFlags: {},
    date: 1,
    message: 'draft',
    ...overrides
  };
}

describe('Solid message legacy-shell compatibility', () => {
  test('ignores identity, text/rich revisions, summary and read-delivery metadata', () => {
    const draft = message({
      id: 1.0001,
      mid: 1.0001,
      random_id: '100',
      pFlags: {currentlyTyping: true},
      message: 'hel',
      rich_message: rich('step')
    });
    const final = message({
      id: 77,
      mid: 77,
      date: 2,
      pFlags: {unread: true, mentioned: true, silent: true},
      message: 'hello',
      entities: [{_: 'messageEntityBold', offset: 0, length: 5}],
      rich_message: rich('step complete'),
      summary_from_language: 'en'
    });

    expect(getSolidMessageBodyStructure(final)).toEqual(getSolidMessageBodyStructure(draft));
  });

  test('ignores what comes in by its own way: reactions, views, shares, comments, a pin', () => {
    const before = message({
      views: 10,
      replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 1, replies_pts: 5, channel_id: 2}
    });
    const after = message({
      pFlags: {pinned: true},
      views: 11,
      forwards: 3,
      reactions: {_: 'messageReactions', pFlags: {}, results: [{_: 'reactionCount', reaction: {_: 'reactionEmoji', emoticon: '👍'}, count: 1}]},
      replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 2, replies_pts: 6, channel_id: 2, max_id: 9}
    });

    expect(getSolidMessageBodyStructure(after)).toEqual(getSolidMessageBodyStructure(before));
    expect(getSolidMessageBodyStructure(message({replies: {_: 'messageReplies', pFlags: {}, replies: 0, replies_pts: 0}})))
    .not.toEqual(getSolidMessageBodyStructure(message()));
    expect(getSolidMessageBodyStructure(message({views: 1}))).not.toEqual(getSolidMessageBodyStructure(message({views: 0})));
  });

  test('a message withheld by an edit, or no longer withheld, is not the same shell', () => {
    const withheld = message({restriction_reason: [{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}]});
    expect(getSolidMessageBodyStructure(withheld)).not.toEqual(getSolidMessageBodyStructure(message()));
  });

  test('keeps shell-affecting media and reply markup structural', () => {
    const source = message();
    const withMedia = message({media: {_: 'messageMediaEmpty'}});
    const withMarkup = message({
      reply_markup: {_: 'replyInlineMarkup', pFlags: {}, rows: []}
    });

    expect(getSolidMessageBodyStructure(withMedia)).not.toEqual(getSolidMessageBodyStructure(source));
    expect(getSolidMessageBodyStructure(withMarkup)).not.toEqual(getSolidMessageBodyStructure(source));
  });

  test('treats the final big-emoji presentation as a shell change', () => {
    const emojiEntity = [{_: 'messageEntityEmoji', offset: 0, length: 2}] as Message.message['entities'];
    const draft = message({
      pFlags: {currentlyTyping: true},
      message: '👍',
      entities: emojiEntity
    });
    const final = message({message: '👍', entities: emojiEntity});

    expect(getSolidMessageBodyStructure(final)).not.toEqual(getSolidMessageBodyStructure(draft));
  });

  test('treats adding or removing the body as a shell change', () => {
    expect(getSolidMessageBodyStructure(message({message: ''})))
    .not.toEqual(getSolidMessageBodyStructure(message({message: 'caption'})));
  });

  test('keeps an empty streamed body compatible with its first final text', () => {
    const draft = message({
      pFlags: {currentlyTyping: true},
      message: ''
    });
    const final = message({message: 'complete'});

    expect(getSolidMessageBodyStructure(final)).toEqual(getSolidMessageBodyStructure(draft));
  });

  test('keeps spoiler entity changes inside the Solid body', () => {
    const source = message({message: 'hidden'});
    const withSpoiler = message({
      message: 'hidden',
      entities: [{_: 'messageEntitySpoiler', offset: 0, length: 6}]
    });

    expect(getSolidMessageBodyStructure(withSpoiler)).toEqual(getSolidMessageBodyStructure(source));
  });

  test('finds a spoiler inside a rich message, which carries no entities of its own', () => {
    const withSpoiler: RichMessage = {
      ...rich(''),
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [
        {_: 'textPlain', text: 'shown '},
        {_: 'textSpoiler', text: {_: 'textPlain', text: 'hidden'}}
      ]}}]
    };

    expect(hasMessageTextSpoilers(message({message: '', rich_message: withSpoiler}))).toBe(true);
    expect(hasMessageTextSpoilers(message({message: '', rich_message: rich('shown')}))).toBe(false);
  });
});
