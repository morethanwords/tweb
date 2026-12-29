import parseEntities from '@lib/richTextProcessor/parseEntities';

export default function getEmojisInText(text: string) {
  const emojis: string[] = [];
  for(const {_, offset, length} of parseEntities(text)) {
    if(_ === 'messageEntityEmoji' && offset !== undefined && length !== undefined) {
      emojis.push(text.slice(offset, offset + length));
    }
  }

  return emojis;
}
