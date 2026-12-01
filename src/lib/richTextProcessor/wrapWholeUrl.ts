import matchEmail from '@richTextProcessor/matchEmail';
import wrapRichText from '@richTextProcessor/wrapRichText';

/**
 * A link to the whole of `url`, as the chat draws one for it. Not what a search for links in it as in text would find:
 * that stops at a login of more than letters and digits (`https://evil.example@good.com/login` would be
 * `https://evil.example`), and an e-mail address with a dot in its name loses what comes before the dot.
 */
export default function wrapWholeUrl(url: string) {
  return wrapRichText(url, {
    entities: [{
      _: matchEmail(url)?.[0] === url ? 'messageEntityEmail' : 'messageEntityUrl',
      offset: 0,
      length: url.length
    }]
  });
}
