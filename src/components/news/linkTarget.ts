import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import matchTelegramUrlHost from '@lib/richTextProcessor/matchTelegramUrlHost';
import {isWebAppNameValid} from '@lib/richTextProcessor/validators';

/** Match `internalLinkProcessor`: only links that actually open a chat should give it a route back to News. */
export type NewsLinkTarget = {username?: string, chatId?: ChatId, peerId?: PeerId};

const NOT_THE_CHAT = ['voicechat', 'videochat', 'livestream', 'boost', 'story', 'appname', 'startapp', 'phone'];

export function getNewsLinkTarget(anchor: Element): NewsLinkTarget | undefined {
  const follow = anchor instanceof HTMLAnchorElement ? anchor.dataset.follow : undefined;
  if(follow !== undefined) return /^\d+$/.test(follow) ? {peerId: (+follow as UserId).toPeerId()} : undefined;
  // Inline links store their handler in `onclick`; previews use the dataset.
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

  const prefix = matchTelegramUrlHost(url)?.prefix;
  let path = [prefix, ...url.pathname.split('/')].filter(Boolean);
  if(path[0] === 's' && path.length > 1) path = path.slice(1);
  if(path[0] === 'c') return byId(path[1]);
  if(['s', 'a', 'c'].includes(path[1]) || (path[1] && isWebAppNameValid(path[1]))) return;
  return named(path[0]);
}

export function isNewsLinkTarget(peerId: PeerId, target: NewsLinkTarget) {
  if(target.peerId) return peerId === target.peerId;
  if(target.chatId) return peerId.isAnyChat() && peerId.toChatId() === target.chatId;
  const usernames = getPeerActiveUsernames(apiManagerProxy.getPeer(peerId)).map((username) => username.toLowerCase());
  return !!target.username && usernames.includes(target.username);
}
