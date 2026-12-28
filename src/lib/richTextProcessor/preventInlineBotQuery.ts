import type {MessageEntity} from '@layer';
import {concatTextsWithEntities} from '@lib/richTextProcessor/concatTextsWithEntities';

/**
 * A text to write that came with a link: a leading `@bot ` would ask that bot as soon as it is in the field, telling
 * the link's author who opened it. A space before it leaves it a plain text (tdesktop's PreventInlineBotQuery), and a
 * draft of such a text keeps it: the field asks as soon as the draft is back in it.
 */
export default function preventInlineBotQuery<T extends {text: string, entities?: MessageEntity[]}>(written: T): T {
  if(!written.text.startsWith('@')) return written;
  const {text, entities} = concatTextsWithEntities<{text: string, entities?: MessageEntity[]}>([{text: ' '}, written]);
  return {...written, text, entities: written.entities && entities};
}
