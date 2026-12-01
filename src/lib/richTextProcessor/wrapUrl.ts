import type addAnchorListener from '@helpers/addAnchorListener';
import {PHONE_NUMBER_REG_EXP} from '.';
import {MOUNT_CLASS_TO} from '@config/debug';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';
import matchTelegramUrlHost, {matchUrlHost, TELESCOPE_LINK_HOST} from '@lib/richTextProcessor/matchTelegramUrlHost';

/** The links that ask to connect through a proxy: a browser cannot, so no handler opens them */
export const PROXY_LINK_TYPES = ['proxy', 'socks'] as const;

/**
 * On a link some of whose text is not drawn as it reads (a spoiler, a custom emoji, a formula, a formatted date, an
 * invisible character): its text says nothing of where it goes, however its letters compare with the address.
 */
export const UNDRAWN_TEXT_ANCHOR_ATTRIBUTE = 'data-undrawn-text';

const ANCHOR_HANDLER_NAME_REG_EXP = /^[A-Za-z_$][\w$]*$/;

/**
 * The window function a link's handler is, as addAnchorListener sets it and an anchor's inline `onclick` calls it:
 * `<protocol>_<name>`, a link's `-` (tg://ton-connect) spelled `_` - in that code the name is an identifier, or the
 * call is not one: `tg_ton-connect(this)` subtracts, and throws a ReferenceError on click.
 */
export function getAnchorHandlerName(name: string, protocol?: string) {
  return (protocol ? protocol + '_' : '') + name.replace(/-/g, '_');
}

/** Whether a handler of this name can be called by it from an inline `onclick` (see `getAnchorHandlerName`) */
export function isAnchorHandlerName(name: string) {
  return ANCHOR_HANDLER_NAME_REG_EXP.test(name);
}

/**
 * Whether a link handler of this name is there: a function the app set on the window itself. The window also
 * shows the document's elements by their ids, and a `tg:` link spells the name, which goes into an inline
 * `onclick` as code: `tg_x=alert(1)(this)` - an element with that id, a rich text's anchor say, is no handler, and
 * a name the code cannot call it by (see `getAnchorHandlerName`) is none either
 */
function hasAnchorHandler(name: string) {
  return isAnchorHandlerName(name) &&
    Object.prototype.hasOwnProperty.call(window, name) &&
    typeof (window as any)[name] === 'function';
}

export default function wrapUrl(url: string, safe?: boolean) {
  url = normalizeUrlProtocol(url);

  const out: {url: string, onclick?: Parameters<typeof addAnchorListener>[0]['name']} = {url};
  // parsed once for every branch below. a url the parser rejects (a port out of range, say) has to
  // leave here as a plain external link: `wrapRichText` does not catch, so a throw would take the
  // whole message render down with it
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch(err) {}

  const telegramUrlMatch = parsedUrl && matchTelegramUrlHost(parsedUrl);

  let tgMatch;
  let onclick: typeof out['onclick'];
  /* if(unsafe === 2) {
    url = 'tg://unsafe_url?url=' + encodeURIComponent(url);
  } else  */if(telegramUrlMatch) {
    const {prefix} = telegramUrlMatch;
    if(prefix) {
      parsedUrl.pathname = prefix + (parsedUrl.pathname === '/' ? '' : parsedUrl.pathname);
    }

    const fullPath = parsedUrl.pathname.slice(1);
    const path = fullPath.split('/');
    // * t.me/<name> or t.me/<name>/, with no username prefix: a link of its own, its parameters in the query
    const isOneSegment = !prefix && (path.length === 1 || (path.length === 2 && !path[1]));

    if(path[0] && path[0][0] === '$' && path[0].length > 1) {
      onclick = 'invoice';
    } else if(path[0].toLowerCase() === 'getpremium') {
      // t.me/GetPremium is the Premium offer in any case and with any tail, never the profile @GetPremium
      onclick = 'premium_offer';
    } else if(/^\+/.test(fullPath) && !PHONE_NUMBER_REG_EXP.test(fullPath)) { // second regexp is for phone numbers (t.me/+38050...)
      onclick = 'joinchat';
    } else if(
      // * the wallet's handler is there only once it is released (lib/wallet/release): a username link till then
      hasAnchorHandler('sendgrams') &&
      path[0].toLowerCase() === 'sendgrams' && isOneSegment
    ) { // t.me/sendgrams/?to=…&amount=…
      onclick = 'sendgrams';
    } else if(
      // * a proxy to connect to, t.me/proxy?server=… as tdesktop reads it (`^proxy/?\?(.+)`), not @proxy
      (PROXY_LINK_TYPES as readonly string[]).includes(path[0].toLowerCase()) &&
      isOneSegment &&
      parsedUrl.search.length > 1
    ) {
      onclick = path[0].toLowerCase() as typeof PROXY_LINK_TYPES[number];
    } else if(path[0]) switch(path[0]) {
      case 'm':
      case 'addlist':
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
        if(path.length !== 1 && !prefix) {
          onclick = path[0];
          break;
        }

      default:
        if(path.length <= 2 || path[1]?.match(/^\d+(?:\?(?:comment|thread)=\d+)?$/) || ['s', 'c', 'a'].includes(path[1])) {
          onclick = 'im';
          break;
        }

        break;
    }
  } else if(
    // Telegram's own media mirror, `telesco.pe/<peer>/<id>` — the exact host, never a subdomain
    matchUrlHost(parsedUrl, [TELESCOPE_LINK_HOST])?.subdomain === '' &&
    /^\/[^/]+\/\d+/.test(parsedUrl.pathname)
  ) {
    onclick = 'im';
  } else if(/^ton:\/\/transfer\//i.test(url)) {
    onclick = getAnchorHandlerName('transfer', 'ton') as any;
  } else if(/^tc:/i.test(url)) { // * a TON Connect link: tc://?v=2&id=…&r=…
    onclick = getAnchorHandlerName('tonconnect', 'tc') as any;
  } else if((tgMatch = url.match(/^tg:(?:\/\/)?(.+?)(?:\?|$)/))) {
    onclick = getAnchorHandlerName(tgMatch[1].split('/')[0], 'tg') as any;

    switch(tgMatch[1]) {
      // * local
      case 'iv': {
        try {
          if(!safe) {
            throw 'unsafe';
          }

          // `safe` only means the wire said webpage_id != 0 — the decoded URL itself is unvetted,
          // so run it through the same protocol filter the incoming url got above
          out.url = normalizeUrlProtocol(decodeURIComponent(parsedUrl.searchParams.get('url')));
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
    // * a tg:// link no handler here knows is the server's to explain (`help.getDeepLinkInfo`); an
    // * `iv` link refused above stays a plain one
    onclick = tgMatch && onclick && hasAnchorHandler('unknownDeepLink') ? 'unknownDeepLink' : undefined;
  }

  out.onclick = onclick;
  return out;
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.wrapUrl = wrapUrl);
