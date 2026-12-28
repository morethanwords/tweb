// @vitest-environment ./src/tests/domEnv.ts
import type {Message} from '@layer';
import filterMessagesByInputFilter from '@appManagers/utils/messages/filterMessagesByInputFilter';
import {getMediaFromMessageOrRich} from '@appManagers/utils/messages/getMediaFromMessage';
import {getMessageWithRichMedia} from '@appManagers/utils/richMessage/getRichMessageMedia';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeSharedMediaMessages, photo, richInlinePicture, richNestedFile, richParagraph, richPhotoAndFile, richTextEmail, richTextUrl, video} from '@/tests/helpers/richMessages';

// Heavy UI dependencies of @components/mediaPeek are unused by getMessageMediaPeekSource;
// mocking them avoids transforming the full media-viewer / sticker graph in jsdom.
vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@lib/rootScope', () => ({default: {}}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: () => document.createDocumentFragment()}));
vi.mock('@components/animationIntersector', () => ({default: {}}));
vi.mock('@components/appMediaPlaybackController', () => ({default: {}}));
vi.mock('@components/mediaPeek/renderMedia', () => ({default: () => {}}));
vi.mock('@components/mediaViewer/mediaFlight', () => ({}));
vi.mock('@components/mediaViewer/snapshotRenderedMedia', () => ({default: () => {}, cloneRenderedMediaSnapshot: () => {}}));
vi.mock('@components/mediaViewer/sourceFloatings', () => ({default: () => {}}));
vi.mock('@components/wrappers/sticker', () => ({STICKER_EFFECT_MULTIPLIER: 1}));

let getMessageMediaPeekSource: typeof import('@components/mediaPeek').getMessageMediaPeekSource;

beforeAll(async() => {
  stubBrowserGlobals();
  ({getMessageMediaPeekSource} = await import('@components/mediaPeek'));
});

const {richPhoto, richVideoAfterPhoto, richText, plainPhoto} = makeSharedMediaMessages();

function filter(inputFilter: Parameters<typeof filterMessagesByInputFilter>[0]['inputFilter'], messages: Message.message[]) {
  return filterMessagesByInputFilter({inputFilter, messages, limit: messages.length});
}

describe('a rich message in the shared media', () => {
  it('is found among photos and videos by the media it stands for', () => {
    const messages = [richPhoto, richVideoAfterPhoto, richText, plainPhoto];
    expect(filter('inputMessagesFilterPhotoVideo', messages)).toEqual([richPhoto, richVideoAfterPhoto, plainPhoto]);
    expect(filter('inputMessagesFilterPhotos', messages)).toEqual([richPhoto, plainPhoto]);
    expect(filter('inputMessagesFilterVideo', messages)).toEqual([richVideoAfterPhoto]);
  });

  it('is found by a link or an e-mail address of its text, but not by a jump to its own header or by code', () => {
    const link = richTextUrl('site', 'https://example.com');
    const email = richTextEmail('write to us', 'a@example.com');
    const code = richParagraph({_: 'textFixed', text: {_: 'textPlain', text: 'console.log(1)'}});
    expect(filter('inputMessagesFilterUrl', [richText, link, richTextUrl('up', '#header'), code, email])).toEqual([link, email]);
  });

  it('is found among the files by a file of its blocks, but not by a picture inside its text', () => {
    const file = richPhotoAndFile();
    const nested = richNestedFile();
    expect(filter('inputMessagesFilterDocument', [file, richInlinePicture(), nested])).toEqual([file, nested]);
  });

  it('is not a file, a song or a GIF for its video', () => {
    for(const inputFilter of ['inputMessagesFilterDocument', 'inputMessagesFilterMusic', 'inputMessagesFilterGif'] as const) {
      expect(filter(inputFilter, [richPhoto, richVideoAfterPhoto])).toEqual([]);
    }
  });

  it('shows the first video before any photo, and nothing without media', () => {
    expect(getMediaFromMessageOrRich(richVideoAfterPhoto)).toBe(video);
    expect(getMediaFromMessageOrRich(richPhoto)).toBe(photo);
    expect(getMediaFromMessageOrRich(richText)).toBeUndefined();
    expect(getMediaFromMessageOrRich(plainPhoto)).toBe(photo);
  });

  it('is handed to what reads a message\'s own media as a message holding that photo or video', () => {
    expect((getMessageWithRichMedia(richVideoAfterPhoto).media as any).document).toBe(video);
    expect((getMessageWithRichMedia(richPhoto).media as any).photo).toBe(photo);
    expect(getMessageWithRichMedia(richPhoto).mid).toBe(richPhoto.mid);
    expect(richPhoto.media, 'the message itself is left as it is').toBeUndefined();
    expect(getMessageWithRichMedia(richText)).toBe(richText);
    expect(getMessageWithRichMedia(plainPhoto)).toBe(plainPhoto);
  });

  it('peeks at the photo or video its tile shows', () => {
    expect(getMessageMediaPeekSource(richVideoAfterPhoto, undefined, true)?.media).toBe(video);
    expect(getMessageMediaPeekSource(richPhoto, undefined, true)?.media).toBe(photo);
    expect(getMessageMediaPeekSource(richText, undefined, true)).toBeUndefined();
    expect(getMessageMediaPeekSource(plainPhoto, undefined, true)?.media).toBe(photo);
  });

  it('keeps out what a peek never shows', () => {
    const outgoing = makeSharedMediaMessages().richPhoto;
    outgoing.pFlags.is_outgoing = true;
    expect(getMessageMediaPeekSource(outgoing, undefined, true)).toBeUndefined();
    expect(getMessageMediaPeekSource(richPhoto)).toBeUndefined();
  });
});
