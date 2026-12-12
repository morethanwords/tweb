import {MessageEntity} from '@layer';
import encodeSpoiler from '@lib/richTextProcessor/encodeSpoiler';

/** ! Still unsafe to use with .innerHTML */
export default function wrapPlainText(text: string, entities: MessageEntity[] = []) {
  entities.forEach((entity) => {
    if(entity._ === 'messageEntitySpoiler') {
      text = encodeSpoiler(text, entity).text;
    }
  });

  return text;
}
