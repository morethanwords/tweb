import matchTelegramUrlHost from '@lib/richTextProcessor/matchTelegramUrlHost';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';

const OAUTH_USERNAME = 'oauth';

/**
 * What `messages.requestUrlAuth` takes for a link that confirms a login started somewhere else: `tg://oauth?token=…`
 * and `tg://resolve?domain=oauth&startapp=…` as they are, `t.me/oauth?startapp=…` in its tg:// form (tdesktop's
 * TryConvertUrlToLocal). Nothing for any other link.
 */
export default function getOAuthUrl(url: string): string | undefined {
  // by its text: older browsers parse no host out of a tg:// address
  const tgMatch = url.match(/^tg:(?:\/\/)?(oauth|resolve)\/?\?([^#]*)/i);
  if(tgMatch) {
    const params = new URLSearchParams(tgMatch[2]);
    const token = tgMatch[1].toLowerCase() === 'oauth' ?
      params.get('token') :
      params.get('domain')?.toLowerCase() === OAUTH_USERNAME && params.get('startapp');
    return token ? url : undefined;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalizeUrlProtocol(url));
  } catch(err) {
    return;
  }

  const match = matchTelegramUrlHost(parsedUrl);
  const username = match && (match.prefix ?? parsedUrl.pathname.split('/')[1]);
  const startapp = parsedUrl.searchParams.get('startapp');
  if(username?.toLowerCase() === OAUTH_USERNAME && startapp) {
    return `tg://resolve?domain=${OAUTH_USERNAME}&startapp=${encodeURIComponent(startapp)}`;
  }
}
