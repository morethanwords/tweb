import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import matchTelegramUrlHost from '@lib/richTextProcessor/matchTelegramUrlHost';
import {isWebAppNameValid} from '@lib/richTextProcessor/validators';

/**
 * The chat a link of a News post names, which opens from News as a card's channel does: a public one by its username
 * (t.me/<username>, tg://resolve?domain=<username>, a mention), a private one by its id (t.me/c/<id>/<post>,
 * tg://privatepost?channel=<id>), a user mentioned by name by theirs. A link the app opens as no chat (an invite, a sticker set, a story, a call, a mini
 * app) names none — read as the app's link handlers read it (`internalLinkProcessor`).
 */
export type NewsLinkTarget = {username?: string, chatId?: ChatId, peerId?: PeerId};

// * what a link opens instead of its chat, by its parameters
const NOT_THE_CHAT = ['voicechat', 'videochat', 'livestream', 'boost', 'story', 'appname', 'startapp', 'phone'];

export function getNewsLinkTarget(anchor: Element): NewsLinkTarget | undefined {
  // * a mention by name: the user's own link (`messageEntityMentionName`), which the app's router opens
  const follow = anchor instanceof HTMLAnchorElement ? anchor.dataset.follow : undefined;
  if(follow !== undefined) return /^\d+$/.test(follow) ? {peerId: (+follow as UserId).toPeerId()} : undefined;
  // * its handler by either carrier, as the app's links have it: a link's inline `onclick`, or a link preview's dataset
  const callback = anchor instanceof HTMLAnchorElement && (anchor.dataset.callback || anchor.getAttribute('onclick'));
  const handler = callback && callback.match(/^(im|tg_resolve|tg_privatepost)(\(|$)/)?.[1];
  if(!handler) return;
  let url: URL;
  try {
    url = new URL(anchor.href);
  } catch(err) {
    return;
  }

  if(NOT_THE_CHAT.some((param) => url.searchParams.has(param))) return;
  const named = (username: string) => username ? {username: username.toLowerCase()} : undefined;
  const byId = (id: string) => /^\d+$/.test(id ?? '') ? {chatId: +id as ChatId} : undefined;
  if(handler === 'tg_resolve') return named(url.searchParams.get('domain'));
  if(handler === 'tg_privatepost') return byId(url.searchParams.get('channel'));

  // * a username's subdomain (durov.t.me/123) leads the path; t.me/s/<username> names it as t.me/<username> does
  const prefix = matchTelegramUrlHost(url)?.prefix;
  let path = [prefix, ...url.pathname.split('/')].filter(Boolean);
  if(path[0] === 's' && path.length > 1) path = path.slice(1);
  if(path[0] === 'c') return byId(path[1]);
  // * a story (s), a story album (a), a collection of gifts (c) of the chat, or a bot's mini app by its name, not the chat
  if(['s', 'a', 'c'].includes(path[1]) || (path[1] && isWebAppNameValid(path[1]))) return;
  return named(path[0]);
}

export function isNewsLinkTarget(peerId: PeerId, target: NewsLinkTarget) {
  if(target.peerId) return peerId === target.peerId;
  if(target.chatId) return peerId.isAnyChat() && peerId.toChatId() === target.chatId;
  const usernames = getPeerActiveUsernames(apiManagerProxy.getPeer(peerId)).map((username) => username.toLowerCase());
  return !!target.username && usernames.includes(target.username);
}
