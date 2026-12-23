import matchEmail from '@richTextProcessor/matchEmail';
import wrapRichText from '@richTextProcessor/wrapRichText';

/** A link to the whole `url`; a search for links in text would stop at a login of more than letters and digits (`https://evil.example@good.com/login`). */
export default function wrapWholeUrl(url: string) {
  return wrapRichText(url, {
    entities: [{
      _: matchEmail(url)?.[0] === url ? 'messageEntityEmail' : 'messageEntityUrl',
      offset: 0,
      length: url.length
    }]
  });
}
