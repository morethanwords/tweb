import type {StoriesSearch} from '@components/stories/store';
import {GeoPoint, MediaArea} from '@layer';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {APP_TABS} from '@lib/appColumns';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import parseUriParams from '@helpers/string/parseUriParams';
import parseChatSpecificTag from '@lib/richTextProcessor/parseChatSpecificTag';

const isSamePlace = (a: MediaArea, b: MediaArea) => {
  const [geoA, geoB] = [a, b].map((area) => (area as MediaArea.mediaAreaGeoPoint).geo as GeoPoint.geoPoint);
  return a._ === b._ &&
    geoA?.lat === geoB?.lat &&
    geoA?.long === geoB?.long &&
    (a as MediaArea.mediaAreaVenue).venue_id === (b as MediaArea.mediaAreaVenue).venue_id;
};

const isSameSearch = (a: StoriesSearch, b: StoriesSearch) => {
  return a.hashtag === b.hashtag &&
    a.peerId === b.peerId &&
    !a.area === !b.area &&
    (!a.area || isSamePlace(a.area, b.area));
};

export default async function openStoriesSearch(search: StoriesSearch, session: AccountSession = getAccountSession()) {
  const {appSidebarLeft, appImManager, tabs} = hotReloadGuard;
  if(mediaSizes.activeScreen !== ScreenSize.large) {
    await appImManager.selectTab(APP_TABS.CHATLIST);
  }

  if(isSessionLeaving(session)) {
    return;
  }

  const history = appSidebarLeft.getHistory();
  const top = history[history.length - 1];
  if(top instanceof tabs.AppStoriesSearchTab && isSameSearch(top.payload.search, search)) {
    return;
  }

  return appSidebarLeft.createTab(tabs.AppStoriesSearchTab).open({search});
}

export async function openStoriesSearchByHashtag(anchor: HTMLAnchorElement, session: AccountSession = getAccountSession()) {
  if(isSessionLeaving(session)) {
    return;
  }

  const managers = bindManagersToSession(rootScope.managers);
  const {query, username} = parseChatSpecificTag(parseUriParams(anchor.href).hashtag);
  let peerId: PeerId;
  if(username) {
    const peer = await hotReloadGuard.internalLinkProcessor.resolveLinkUsername(username, managers);
    if(!peer) {
      return;
    }

    peerId = peer.id.toPeerId(peer._ !== 'user');
  }

  return openStoriesSearch({hashtag: query, peerId}, session);
}
