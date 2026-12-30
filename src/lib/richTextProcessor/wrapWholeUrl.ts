import matchEmail from '@richTextProcessor/matchEmail';
import wrapRichText from '@richTextProcessor/wrapRichText';

/** A known address can contain characters that stop a search for links in text, e.g. a login with % escapes. */
export default function wrapWholeUrl(url: string) {
  return wrapRichText(url, {
    entities: [{
      _: matchEmail(url)?.[0] === url ? 'messageEntityEmail' : 'messageEntityUrl',
      offset: 0,
      length: url.length
    }]
  });
}
