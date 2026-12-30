import {MessageEntity} from '@layer';


export default function trimRichText(text: string, entities: MessageEntity[]) {
  const originalText = text;
  entities = structuredClone(entities);
  let left = originalText.match(/^\s*/)?.[0].length ?? 0;
  if(left) {
    // Desktop stops at the first monospace entity, including inline code.
    for(const entity of entities) {
      if(entity._ === 'messageEntityPre' || entity._ === 'messageEntityCode') {
        left = Math.min(left, entity.offset);
      }
    }
  }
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
