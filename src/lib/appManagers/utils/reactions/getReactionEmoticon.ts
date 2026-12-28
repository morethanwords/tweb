import type {Reaction} from '@layer';
import type {ReadingManagers} from '@lib/managers';

export default async function getReactionEmoticon(managers: ReadingManagers, reaction?: Reaction) {
  if(reaction?._ === 'reactionEmoji') {
    return reaction.emoticon;
  }

  if(reaction?._ === 'reactionCustomEmoji') {
    const doc = await managers.appEmojiManager.getCustomEmojiDocument(reaction.document_id);
    return doc?.stickerEmojiRaw;
  }
}
