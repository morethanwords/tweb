import {MessageEntity} from '@layer';


export default function trimRichText(text: string, entities: MessageEntity[]) {
  const originalText = text;
  entities = structuredClone(entities);
  const left = originalText.match(/^\s*/)?.[0].length ?? 0;
  text = originalText.slice(left).trimEnd();
  const right = left + text.length;

  entities = entities.filter((entity) => {
    const {offset, length} = entity;
    if(offset === undefined || length === undefined) {
      return false;
    }

    const start = Math.max(left, offset);
    const end = Math.min(right, offset + length);
    entity.offset = start - left;
    entity.length = end - start;
    return entity.length > 0;
  });

  return {text, entities};
}
