import anonymize, {maskedFile} from '@lib/debug/langShotsAnonymize';

const PRIVATE = 'Private words';
const own = (text = PRIVATE) => ({_: 'textWithEntities', text, entities: [{_: 'messageEntityBold', offset: 0, length: 7}]});
const photo = () => ({
  _: 'photo', id: '1', access_hash: '2', dc_id: 2,
  sizes: [{_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array(3)}, {_: 'photoSize', type: 'x', w: 800, h: 600, size: 90000}],
  video_sizes: [{_: 'videoSize'}]
});
const document = (id: string, mime_type: string, ...attributes: string[]) => ({
  _: 'document', id, access_hash: '7', mime_type, attributes: attributes.map((_) => ({_})),
  thumbs: [{_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array(3)}, {_: 'photoSize', type: 'm', w: 320, h: 200, size: 9000}]
});
const located = ({id, access_hash}: any, thumb_size = '') => ({location: {_: 'inputDocumentFileLocation', id, access_hash, thumb_size}, offset: 0});

describe('what a signed-in walk shows of the account', () => {
  test('no text of a message, wherever it holds it', () => {
    const message = anonymize({
      _: 'message', id: 5, message: PRIVATE, post_author: PRIVATE, from_rank: PRIVATE, factcheck: {_: 'factCheck', text: own()},
      reply_to: {_: 'messageReplyHeader', quote_text: PRIVATE, reply_media: {_: 'messageMediaVenue', title: PRIVATE, address: PRIVATE, geo: {_: 'geoPoint', lat: 1.25, long: 2.5}}},
      reply_markup: {_: 'replyInlineMarkup', rows: [{_: 'keyboardButtonRow', buttons: [{_: 'keyboardInlineButton', text: PRIVATE}]}]},
      media: {
        _: 'messageMediaToDo',
        todo: {_: 'todoList', title: own(), list: [{_: 'todoItem', id: 1, title: own()}, {_: 'todoItem', id: 2, title: own()}]}
      }
    });
    expect(JSON.stringify(message)).not.toMatch(/Private|1\.25|messageEntityBold/);
    expect(message.media.todo.list.map((item: any) => item.title.text)).toEqual(['Tickets', 'Passport']);
  });

  test.each([
    ['a poll', {_: 'messageMediaPoll', poll: {_: 'poll', question: own(), answers: [{_: 'pollAnswer', text: own()}]}, results: {_: 'pollResults', solution: PRIVATE}}],
    ['a game', {_: 'messageMediaGame', game: {_: 'game', title: PRIVATE, description: PRIVATE, photo: photo()}}],
    ['a gift', {_: 'savedStarGift', message: own()}],
    ['an action', {_: 'messageActionTodoAppendTasks', list: [{_: 'todoItem', id: 1, title: own()}]}],
    ['a draft', {_: 'draftMessage', message: '', rich_message: {blocks: [PRIVATE]}}],
    ['a member', {_: 'channelParticipantAdmin', rank: PRIVATE}]
  ])('nor of %s', (_, value) => {
    expect(JSON.stringify(anonymize(value))).not.toMatch(/Private/);
  });

  test('Telegram\'s own texts stay', () => {
    const {title} = anonymize({_: 'pendingSuggestion', title: own('Add your birthday'), description: own('It is soon')});
    expect(title.text).toBe('Add your birthday');
  });

  test('a photo is a drawn picture, whatever size is asked for', () => {
    const {photo: known} = anonymize({_: 'messageMediaPhoto', photo: photo()});
    expect(known.sizes.map(({_}) => _)).toEqual(['photoSize']);
    expect(known.video_sizes).toBeUndefined();
    const location = {_: 'inputPhotoFileLocation', id: '1', access_hash: '2', thumb_size: 'x'};
    const file: any = maskedFile('upload.getFile', {location, offset: 0});
    expect([...file.bytes.slice(1, 4)]).toEqual([...'PNG'].map((char) => char.charCodeAt(0)));
    expect(maskedFile('upload.getFile', {location, offset: 131072})!.bytes).toHaveLength(0);
    expect(maskedFile('upload.getWebFile', {location: {_: 'inputWebFileGeoPointLocation'}, offset: 0})!.bytes.length).toBeGreaterThan(0);
  });

  test('no birthday, label of a saved tag, sticker set\'s name or balance', () => {
    expect(anonymize({_: 'userFull', birthday: {_: 'birthday', day: 3, month: 9, year: 1988}})).not.toHaveProperty('birthday');
    const {birthday} = anonymize({_: 'contactBirthday', birthday: {_: 'birthday', day: 3, month: 9, year: 1988}});
    expect(birthday).toEqual({_: 'birthday', day: 12, month: 4});

    const shown = anonymize([
      {_: 'savedReactionTag', title: PRIVATE, count: 3},
      {_: 'botMenuButton', text: PRIVATE, url: ''},
      {_: 'forumTopic', id: 1, title: PRIVATE},
      {_: 'stickerSet', id: '7', pFlags: {}, title: PRIVATE, short_name: 'Private_by_somebody'},
      {_: 'stickerSet', id: '8', pFlags: {official: true}, title: 'Animated Emojies', short_name: 'AnimatedEmojies'}
    ]);
    expect(JSON.stringify(shown)).not.toMatch(/Private/);
    expect(shown[4].short_name).toBe('AnimatedEmojies');

    const amount = (amount: number) => ({_: 'payments.starsStatus', balance: {_: 'starsAmount', amount, nanos: 5}});
    expect(anonymize(amount(180706)).balance).toEqual({_: 'starsAmount', amount: 1250, nanos: 0});
    expect(anonymize(amount(0)).balance.amount).toBe(0);
    expect(anonymize({_: 'walletState', balance: '987654321000'}).balance).toBe('12500000000');
    expect(anonymize({_: 'walletState', balance: 0}).balance).toBe(0);
  });

  test('a file of somebody\'s is masked, a vector and Telegram\'s own are not', () => {
    const {document: video} = anonymize({_: 'messageMediaDocument', document: document('10', 'video/mp4', 'documentAttributeVideo')});
    expect(video.thumbs.map(({_}) => _)).toEqual(['photoSize']);
    expect(maskedFile('upload.getFile', located(video, 'm'))!.bytes.length).toBeGreaterThan(0);
    expect(maskedFile('upload.getFile', located(video))!.bytes).toHaveLength(0);

    const {document: vector} = anonymize({_: 'messageMediaDocument', document: document('11', 'application/x-tgsticker', 'documentAttributeSticker')});
    expect(maskedFile('upload.getFile', located(vector))).toBeUndefined();
    const {document: moving} = anonymize({_: 'messageMediaDocument', document: document('13', 'video/webm', 'documentAttributeVideo', 'documentAttributeSticker')});
    expect(moving).toMatchObject({mime_type: 'image/webp', attributes: [{_: 'documentAttributeSticker'}]});
    expect(maskedFile('upload.getFile', located(moving))!.bytes.length).toBeGreaterThan(0);
    const official = anonymize({_: 'messages.stickerSet', set: {_: 'stickerSet', pFlags: {official: true}}, documents: [document('14', 'image/webp', 'documentAttributeSticker')]});
    expect(maskedFile('upload.getFile', located(official.documents[0]))).toBeUndefined();
    const {videos} = anonymize({_: 'help.premiumPromo', videos: [document('12', 'video/mp4', 'documentAttributeVideo')]});
    expect(maskedFile('upload.getFile', located(videos[0]))).toBeUndefined();
    expect(maskedFile('help.getNearestDc')).toBeUndefined();
  });
});
