import type {AppManagers} from '@lib/managers';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import {bindActiveWindowListener, getAppWindow} from '@helpers/appWindow';
import {PEER_STORIES_POLL_INTERVAL} from '@appManagers/utils/stories/canPollPeerStories';
import noop from '@helpers/noop';

const FLUSH_DELAY = 500;

type Watched = {peerId: PeerId, managers: AppManagers};

const watched: Map<Element, Watched> = new Map();
const inSight: Set<Element> = new Set();
const pending: Map<AppManagers, Set<PeerId>> = new Map();
let flushTimeout: number, repollTimeout: number, stopWaitingForShow: () => void;

const observer = createAppWindowIntersectionObserver((entries) => {
  for(const {target, isIntersecting} of entries) {
    const item = watched.get(target);
    if(!item) {
      continue;
    }

    if(isIntersecting) {
      inSight.add(target);
      addPending(item);
    } else {
      // * out of the document is only out of sight: an avatar put in once its picture is ready (the topbar's, the
      // * profile's) is first reported before that, and a row a list takes out keeps its avatar to be put back -
      // * an avatar is let go of when it is (`unwatchPeerStories`), not when it leaves the document
      inSight.delete(target);
    }
  }

  if(!inSight.size) {
    stopRepoll();
  }

  scheduleFlush();
});

function addPending({peerId, managers}: Watched) {
  let peerIds = pending.get(managers);
  if(!peerIds) {
    pending.set(managers, peerIds = new Set());
  }

  peerIds.add(peerId);
}

function scheduleFlush() {
  if(!pending.size || flushTimeout || stopWaitingForShow) {
    return;
  }

  flushTimeout = window.setTimeout(flush, FLUSH_DELAY);
}

function flush() {
  clearTimeout(flushTimeout);
  flushTimeout = undefined;
  if(getAppWindow().document.hidden) {
    stopWaitingForShow ??= bindActiveWindowListener((win) => win.document, 'visibilitychange', () => {
      if(getAppWindow().document.hidden) {
        return;
      }

      stopWaitingForShow();
      stopWaitingForShow = undefined;
      flush();
    });
    return;
  }

  for(const [managers, peerIds] of pending) {
    managers.appStoriesManager.pollPeersStories([...peerIds]).catch(noop);
  }

  pending.clear();
  scheduleRepoll();
}

function stopRepoll() {
  clearTimeout(repollTimeout);
  repollTimeout = undefined;
}

function scheduleRepoll() {
  if(!inSight.size || repollTimeout) {
    return;
  }

  repollTimeout = window.setTimeout(() => {
    repollTimeout = undefined;
    inSight.forEach((element) => addPending(watched.get(element)));
    if(pending.size) {
      flush();
    }
  }, PEER_STORIES_POLL_INTERVAL);
}

export function watchPeerStories(element: HTMLElement, peerId: PeerId, managers: AppManagers) {
  const item = watched.get(element);
  if(item?.peerId === peerId && item.managers === managers) {
    return;
  }

  if(item) {
    unwatchPeerStories(element);
  }

  watched.set(element, {peerId, managers});
  observer.observe(element);
}

export function unwatchPeerStories(element: Element) {
  if(!watched.delete(element)) {
    return;
  }

  observer.unobserve(element);
  if(inSight.delete(element) && !inSight.size) {
    stopRepoll();
  }
}
