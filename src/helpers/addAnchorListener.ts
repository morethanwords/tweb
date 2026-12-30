import wrapUrl, {getAnchorHandlerName, isAnchorHandlerName, UNDRAWN_TEXT_ANCHOR_ATTRIBUTE} from '@lib/richTextProcessor/wrapUrl';
import matchTelegramUrlHost from '@lib/richTextProcessor/matchTelegramUrlHost';
import cancelEvent from '@helpers/dom/cancelEvent';
import parseUriParams from '@helpers/string/parseUriParams';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';


type InternalLinkAnchorType =
  | 'showMaskedAlert'
  | 'execBotCommand'
  | 'searchByHashtag'
  | 'addstickers'
  | 'im'
  | 'resolve'
  | 'oauth'
  | 'privatepost'
  | 'voicechat'
  | 'call'
  | 'joinchat'
  | 'join'
  | 'invoice'
  | 'addemoji'
  | 'setMediaTimestamp'
  | 'addlist'
  | 'botinvite'
  | 'boost'
  | 'premium_offer'
  | 'giftcode'
  | 'm'
  | 'message'
  | 'stars_topup'
  | 'stars'
  | 'ton'
  | 'grams'
  | 'share'
  | 'msg_url'
  | 'nft'
  | 'iv'
  | 'new'
  | 'settings'
  | 'contacts'
  | 'chats'
  | 'addstyle'
  | 'contact'
  | 'proxy'
  | 'socks'
  | 'webproxy'
  | 'confirmphone'
  | 'unknownDeepLink'
  | 'sendgrams'
  | 'transfer'
  | 'openTonAddress'
  | 'ton-connect'
  | 'tonconnect'
;

export const UNSAFE_ANCHOR_LINK_TYPES: Set<InternalLinkAnchorType> = new Set([
  'showMaskedAlert',
  'execBotCommand'
]);

const linkHandlers: Map<string, Function> = new Map();
let followingAppWindow = false;

/** A window function a link's inline `onclick` calls by name: the app's window must have it too (it may be a Document PiP window). */
export function setLinkHandler(name: string, handler: Function) {
  linkHandlers.set(name, handler);
  (window as any)[name] = handler;
  (getAppWindow() as any)[name] = handler;
  if(!followingAppWindow) {
    followingAppWindow = true;
    onAppWindowChange((win) => linkHandlers.forEach((handler, name) => (win as any)[name] = handler));
  }
}

export default function addAnchorListener<
  Params extends {
    pathnameParams?: any,
    uriParams?: any
  }
>(options: {
  name: InternalLinkAnchorType,
  protocol?: 'tg' | 'ton' | 'tc',
  callback: (params: Params & {element?: HTMLAnchorElement, masked?: boolean, event?: Event}) => any,
  noPathnameParams?: boolean,
  noUriParams?: boolean,
  noCancelEvent?: boolean
}) {
  const handlerName = getAnchorHandlerName(options.name, options.protocol);
  if(!isAnchorHandlerName(handlerName)) {
    throw new Error(`a link handler is called by its name from an anchor's onclick, which ${handlerName} cannot be`);
  }

  setLinkHandler(handlerName, (element?: HTMLAnchorElement, e?: Event) => {
    // * the click an inline `onclick` runs for, at the link itself: the current event of the window whose code that
    // * `onclick` was compiled as - this one's, or that of the Document PiP window the client is in. A click handed to
    // * the link by a press beside it (`link.click()`) runs within that press, the other window's current event
    const event = e ||
      [window.event, getAppWindow().event].find((event) => event?.currentTarget === element) ||
      window.event;
    !options.noCancelEvent && cancelEvent(event);

    let href = element?.href;
    if(!element || !href) {
      return;
    }

    let pathnameParams: any[] | undefined;
    let uriParams: any;

    const u = new URL(href);
    const match = matchTelegramUrlHost(u);
    if(match?.prefix) {
      u.pathname = match.prefix + (u.pathname === '/' ? '' : u.pathname);
      href = u.toString();
    }

    if(!options.noPathnameParams) pathnameParams = new URL(href).pathname.split('/').slice(1);
    if(!options.noUriParams) uriParams = parseUriParams(href);

    const masked = (element.href !== wrapUrl(element.textContent ?? '').url || element.hasAttribute(UNDRAWN_TEXT_ANCHOR_ATTRIBUTE)) &&
      element.getAttribute('safe') === null;
    const result = options.callback({
      ...{pathnameParams, uriParams} as Params,
      element,
      masked,
      event
    });

    if(!e?.isTrusted) {
      return result;
    }
  });
}

const MIDDLE_BUTTON = 1;

/** Dispatched, bubbling, from a masked link once its alert's Open has followed it. */
export const MASKED_LINK_OPENED_EVENT = 'masked-link-opened';

export const isMaskedAnchor = (anchor: HTMLAnchorElement) => !!anchor && getAnchorCallbackName(anchor) === 'showMaskedAlert';

/** The link whose handler a press on `anchor` runs: its own, or, with none, the web page preview's it is in. */
export const getHandlingAnchor = (anchor: HTMLAnchorElement) =>
  getAnchorCallbackName(anchor) ? anchor : anchor.closest<HTMLAnchorElement>('.webpage') ?? anchor;

/** A link its alert asks about first: a masked one, or one handled by a masked web page preview. */
export const isMaskedLink = (anchor: HTMLAnchorElement) => isMaskedAnchor(getHandlingAnchor(anchor));

export function getAnchorCallbackName(anchor: HTMLAnchorElement) {
  const fromDataset = anchor.dataset.callback;
  if(fromDataset) {
    return fromDataset;
  }

  const onclick = anchor.getAttribute('onclick');
  if(!onclick) {
    return undefined;
  }

  const index = onclick.indexOf('(');
  return index > 0 ? onclick.slice(0, index) : undefined;
}

/**
 * A middle click skips the `onclick` that asks before a masked link opens, so it is answered with the same alert. The native
 * context menu and dragging the link out cannot be held back. A link of the app's own (`tg:`: a hashtag, a bot's command) is
 * nothing a browser can open in a new tab: it does what a click does, as in tdesktop.
 */
function onAnchorAuxClick(e: MouseEvent) {
  if(e.button !== MIDDLE_BUTTON || e.defaultPrevented) {
    return false;
  }

  // the innermost anchor, not the innermost MASKED one: a plain link nested in a masked web-page
  // box carries its own destination, and the box's alert would name a url nobody clicked
  const anchor = (e.target as Element)?.closest?.('a');
  if(!anchor?.href) {
    return false;
  }

  if(!isMaskedAnchor(anchor)) {
    if(anchor.protocol !== 'tg:' || !getAnchorCallbackName(anchor)) {
      return false;
    }

    cancelEvent(e);
    anchor.click();
    return true;
  }

  const showMaskedAlert = (window as any).showMaskedAlert;
  if(!showMaskedAlert) {
    return false;
  }

  cancelEvent(e);
  showMaskedAlert(anchor, e);
  return true;
}

let listeningForAnchorAuxClicks = false;
export function listenForAnchorAuxClicks() {
  if(listeningForAnchorAuxClicks) {
    return;
  }

  listeningForAnchorAuxClicks = true;
  // bubble phase on purpose: a capture-phase guard closer to the content (hidden links inside
  // bubbles, the read-only preview chat) gets to swallow the click before this one sees it.
  // In the document the app is in: a Document PiP window's, when the client has moved there
  bindActiveWindowListener((win) => win.document, 'auxclick', onAnchorAuxClick);
}
