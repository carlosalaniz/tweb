import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import matchTelegramUrlHost, {matchUrlHost} from '@lib/richTextProcessor/matchTelegramUrlHost';
import {isWebAppNameValid} from '@lib/richTextProcessor/validators';
import {getAnchorCallbackName, getHandlingAnchor} from '@helpers/addAnchorListener';

/** Match `internalLinkProcessor`: only links that actually open a chat should give it a route back to News. */
export type NewsLinkTarget = {username?: string, chatId?: ChatId, peerId?: PeerId};

const NOT_THE_CHAT = ['voicechat', 'videochat', 'livestream', 'boost', 'story', 'appname', 'startapp', 'phone'];
const INSTANT_VIEW_HOSTS = ['telegra.ph', 'te.legra.ph'];

export type FeedLinkAction = {action: 'open_iv', kind?: undefined} | {action: 'open_link', kind: 'external' | 'in_app'};

const parseHref = (anchor: HTMLAnchorElement): URL | undefined => {
  try {
    return new URL(anchor.href);
  } catch(err) {}
};

/**
 * What a press on a link in a post reports, by the link that handles it: Instant View (a preview or a link that opens
 * one, as iOS's telegra.ph rule; with Ctrl or Cmd its page opens instead), or a link that opens in Telegram (a t.me or
 * tg: link) or outside it (anything else, a phone or a mail address too, as iOS).
 */
export function getFeedLinkAction(pressed: HTMLAnchorElement, e?: MouseEvent): FeedLinkAction {
  const anchor = getHandlingAnchor(pressed);
  const url = parseHref(anchor);

  const modified = e?.metaKey || e?.ctrlKey;
  const iv = anchor.dataset.instantView !== undefined || getAnchorCallbackName(anchor) === 'tg_iv' ||
    (url && matchUrlHost(url, INSTANT_VIEW_HOSTS));
  if(iv && !modified) {
    return {action: 'open_iv'};
  }

  const inApp = url?.protocol === 'tg:' || !!(url && matchTelegramUrlHost(url)) || !!getNewsLinkTarget(anchor);
  return {action: 'open_link', kind: inApp ? 'in_app' : 'external'};
}

export function getNewsLinkTarget(anchor: Element): NewsLinkTarget | undefined {
  if(!(anchor instanceof HTMLAnchorElement)) return;
  const follow = anchor.dataset.follow;
  if(follow !== undefined) return /^\d+$/.test(follow) ? {peerId: (+follow as UserId).toPeerId()} : undefined;
  // Inline links store their handler in `onclick`; previews use the dataset.
  const handler = getAnchorCallbackName(anchor);
  if(handler !== 'im' && handler !== 'tg_resolve' && handler !== 'tg_privatepost') return;
  const url = parseHref(anchor);
  if(!url || NOT_THE_CHAT.some((param) => url.searchParams.has(param))) return;
  const named = (username: string | null | undefined) => username ? {username: username.toLowerCase()} : undefined;
  const byId = (id: string | null | undefined) => id && /^\d+$/.test(id) ? {chatId: +id as ChatId} : undefined;
  if(handler === 'tg_resolve') return named(url.searchParams.get('domain'));
  if(handler === 'tg_privatepost') return byId(url.searchParams.get('channel'));

  const prefix = matchTelegramUrlHost(url)?.prefix;
  let path = [prefix, ...url.pathname.split('/')].filter((part): part is string => !!part);
  if(path[0] === 's' && path.length > 1) path = path.slice(1);
  if(path[0] === 'c') return byId(path[1]);
  if(['s', 'a', 'c'].includes(path[1]) || (path[1] && isWebAppNameValid(path[1]))) return;
  return named(path[0]);
}

export function isNewsLinkTarget(peerId: PeerId, target: NewsLinkTarget) {
  if(target.peerId) return peerId === target.peerId;
  if(target.chatId) return peerId.isAnyChat() && peerId.toChatId() === target.chatId;
  const usernames = getPeerActiveUsernames(apiManagerProxy.getPeer(peerId)).map((username) => username?.toLowerCase());
  return !!target.username && usernames.includes(target.username);
}
