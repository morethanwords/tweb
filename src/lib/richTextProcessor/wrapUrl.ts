import type addAnchorListener from '@helpers/addAnchorListener';
import {PHONE_NUMBER_REG_EXP} from '.';
import {MOUNT_CLASS_TO} from '@config/debug';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';
import matchTelegramUrlHost, {matchUrlHost, TELESCOPE_LINK_HOST} from '@lib/richTextProcessor/matchTelegramUrlHost';

export const PROXY_LINK_TYPES = ['proxy', 'socks', 'webproxy'] as const;

/** What has a page on t.me and no screen here: the words are reserved, so nobody has the username they spell. Without its tail or query one is read as before */
const WEB_PAGE_PATH_REG_EXP = /^(?:(?:bg|addtheme|setlanguage|login|auction|newbot)\/[^/?]|iv\/?\?.)/i;

export const UNDRAWN_TEXT_ANCHOR_ATTRIBUTE = 'data-undrawn-text';

const ANCHOR_HANDLER_NAME_REG_EXP = /^[A-Za-z_$][\w$]*$/;

/** A link's `-` (tg://ton-connect) is spelled `_`: in the inline `onclick` `tg_ton-connect(this)` subtracts and throws on click. */
export function getAnchorHandlerName(name: string, protocol?: string) {
  return (protocol ? protocol + '_' : '') + name.replace(/-/g, '_');
}

export function isAnchorHandlerName(name: string) {
  return ANCHOR_HANDLER_NAME_REG_EXP.test(name);
}

/** Only a function the app set on the window itself: the window also shows elements by id, and `tg_x=alert(1)(this)` goes into an inline `onclick` as code. */
function hasAnchorHandler(name: string) {
  return isAnchorHandlerName(name) &&
    Object.prototype.hasOwnProperty.call(window, name) &&
    typeof (window as any)[name] === 'function';
}

export default function wrapUrl(url: string, safe?: boolean) {
  url = normalizeUrlProtocol(url);

  const out: {url: string, onclick?: Parameters<typeof addAnchorListener>[0]['name']} = {url};
  // parsed once; a url the parser rejects must leave as a plain external link, as `wrapRichText` does not catch a throw
  let parsedUrl: URL | undefined;
  try {
    parsedUrl = new URL(url);
  } catch(err) {}

  const telegramUrlMatch = parsedUrl && matchTelegramUrlHost(parsedUrl);

  let tgMatch;
  let onclick: typeof out['onclick'];
  if(parsedUrl && telegramUrlMatch) {
    const {prefix} = telegramUrlMatch;
    if(prefix) {
      parsedUrl.pathname = prefix + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname);
    }

    const fullPath = parsedUrl.pathname.slice(1);
    const path = fullPath.split('/');
    const isOneSegment = !prefix && (path.length === 1 || (path.length === 2 && !path[1]));
    const section = path[0].toLowerCase();

    if(path[0] && path[0][0] === '$' && path[0].length > 1) {
      onclick = 'invoice';
    } else if(section === 'getpremium') {
      // t.me/GetPremium is the Premium offer in any case and with any tail, never the profile @GetPremium
      onclick = 'premium_offer';
    } else if(/^\+/.test(fullPath) && !PHONE_NUMBER_REG_EXP.test(fullPath)) {
      onclick = 'joinchat';
    } else if(
      hasAnchorHandler('sendgrams') &&
      section === 'sendgrams' && isOneSegment
    ) {
      onclick = 'sendgrams';
    } else if(
      // * a proxy to connect to, t.me/proxy?server=… as tdesktop reads it (`^proxy/?\?(.+)`), not @proxy
      (PROXY_LINK_TYPES as readonly string[]).includes(section) &&
      isOneSegment &&
      parsedUrl.search.length > 1
    ) {
      onclick = section as typeof PROXY_LINK_TYPES[number];
    } else if(section === 'confirmphone' && isOneSegment && parsedUrl.search.length > 1) {
      onclick = 'confirmphone';
    } else if(path[0]) switch(section) {
      case 'm':
      case 'addlist':
      case 'botinvite':
      case 'joinchat':
      case 'addstickers':
      case 'addemoji':
      case 'voicechat':
      case 'call':
      case 'invoice':
      case 'boost':
      case 'giftcode':
      case 'share':
      case 'nft':
      case 'addstyle':
      case 'contact':
        // * `share/?url=…` names no second segment
        if(!prefix && (!isOneSegment || (section === 'share' && path.length === 2))) {
          onclick = section;
          break;
        }

      default:
        if(!prefix && WEB_PAGE_PATH_REG_EXP.test(fullPath + parsedUrl.search)) {
          break;
        }

        if(path.length <= 2 || path[1]?.match(/^\d+(?:\?(?:comment|thread)=\d+)?$/) || ['s', 'c', 'a'].includes(path[1])) {
          onclick = 'im';
          break;
        }

        break;
    }
  } else if(
    parsedUrl &&
    matchUrlHost(parsedUrl, [TELESCOPE_LINK_HOST])?.subdomain === '' &&
    /^\/[^/]+\/\d+/.test(parsedUrl.pathname)
  ) {
    onclick = 'im';
  } else if(/^ton:\/\/transfer\//i.test(url)) {
    onclick = getAnchorHandlerName('transfer', 'ton') as any;
  } else if(/^tc:/i.test(url)) {
    onclick = getAnchorHandlerName('tonconnect', 'tc') as any;
  } else if((tgMatch = url.match(/^tg:(?:\/\/)?(.+?)(?:\?|$)/))) {
    onclick = getAnchorHandlerName(tgMatch[1].split('/')[0], 'tg') as any;

    switch(tgMatch[1]) {
      case 'iv': {
        try {
          if(!safe) {
            throw 'unsafe';
          }

          const ivUrl = parsedUrl?.searchParams.get('url');
          if(typeof ivUrl !== 'string') {
            throw 'missing url';
          }

          // `safe` only means webpage_id != 0: the decoded URL is unvetted, so it gets the same protocol filter
          out.url = normalizeUrlProtocol(ivUrl);
        } catch(err) {
          onclick = undefined;
        }
        break;
      }
    }
  }/*  else if(!safe) {
    url = 'tg://unsafe_url?url=' + encodeURIComponent(url);
  } */

  if(!onclick || !hasAnchorHandler(onclick)) {
    // a tg:// link no handler knows is the server's to explain (`help.getDeepLinkInfo`); a refused `iv` link stays plain
    onclick = tgMatch && onclick && hasAnchorHandler('unknownDeepLink') ? 'unknownDeepLink' : undefined;
  }

  out.onclick = onclick;
  return out;
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.wrapUrl = wrapUrl);
