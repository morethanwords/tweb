import type {Message} from '@layer';
import type {NewsPost} from '@components/news/feed';
import type {NewsTranslator} from '@components/news/translation';

export function makeChannelPost(channelId: number, mid = 1, text = 'Der schnelle braune Fuchs springt über den faulen Hund') {
  return {
    _: 'message',
    pFlags: {post: true},
    id: mid,
    mid,
    peerId: (channelId as ChatId).toPeerId(true),
    peer_id: {_: 'peerChannel', channel_id: channelId},
    date: 1,
    message: text
  } as Message.message;
}

export function makeNewsPost(channelId: number): NewsPost {
  const message = makeChannelPost(channelId);
  return {key: 'post' + channelId, message, parts: [message]} as NewsPost;
}

/** The post's card with its translation asked for from the menu. */
export async function askTranslated(translator: NewsTranslator, post: NewsPost, lang: TranslatableLanguageISO) {
  const {shown} = translator.use(post);
  await translator.detect(post).promise;
  translator.translatePost(post, lang);
  return shown;
}

/** The same, once the translation has come. */
export async function showTranslated(...args: Parameters<typeof askTranslated>) {
  const shown = await askTranslated(...args);
  await vi.waitFor(() => expect(shown()).toBeDefined());
  return shown;
}
