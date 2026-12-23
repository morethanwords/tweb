/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import createAppWindowIntersectionObserver, {AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import {prepareTransferCommentInSight} from '@components/wallet/transferComment';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange, setAppWindowTimeout} from '@helpers/appWindow';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import overlayCounter from '@helpers/overlayCounter';
import type Chat from '@components/chat/chat';

export const COMMENT_SIGHT = 1000;
const COMMENT_SIGHT_SHARE = .5;

let commentSight: AppWindowIntersectionObserver, offCommentSightVisibility: () => void, offCommentSightWindow: () => void,
  offCommentSightOverlay: () => void, offCommentSightChat: () => void;
const commentsWatched: Set<Element> = new Set();
const commentSightShares: Map<Element, number> = new Map();
// * each on the window the app was in when it was set: Document PiP has timers of its own
const commentSightTimers: Map<Element, () => void> = new Map();

function clearCommentSightTimer(element: Element) {
  commentSightTimers.get(element)?.();
  commentSightTimers.delete(element);
}

function clearCommentSightTimers() {
  commentSightTimers.forEach((_, element) => clearCommentSightTimer(element));
}

function stopCommentSight() {
  clearCommentSightTimers();
  commentSightShares.clear();
  commentsWatched.clear();
  commentSight?.disconnect();
  offCommentSightVisibility?.();
  offCommentSightWindow?.();
  offCommentSightOverlay?.();
  offCommentSightChat?.();
  commentSight = offCommentSightVisibility = offCommentSightWindow = offCommentSightOverlay = offCommentSightChat =
    undefined;
}

function isChatUnseen() {
  return getAppWindow().document.visibilityState === 'hidden' || overlayCounter.isOverlayActive;
}

function armCommentSight(target: Element) {
  clearCommentSightTimer(target);
  if((commentSightShares.get(target) ?? 0) < COMMENT_SIGHT_SHARE || isChatUnseen()) {
    return;
  }

  const observer = commentSight;
  commentSightTimers.set(target, setAppWindowTimeout(() => {
    const chat = hotReloadGuard.appImManager?.chat;
    if(
      commentSight !== observer ||
      !commentsWatched.has(target) ||
      isChatUnseen() ||
      (chat && !chat.bubbles?.chatInner.contains(target))
    ) {
      return;
    }

    stopCommentSight();
    prepareTransferCommentInSight();
  }, COMMENT_SIGHT));
}

export default function watchCommentSight(element: Element) {
  if(!commentSight) {
    const observer = commentSight = createAppWindowIntersectionObserver((entries) => {
      if(commentSight !== observer) return;
      for(const {target, intersectionRatio} of entries) {
        if(!commentsWatched.has(target)) continue;
        commentSightShares.set(target, intersectionRatio);
        armCommentSight(target);
      }
    }, {threshold: COMMENT_SIGHT_SHARE});
    const rearm = () => commentsWatched.forEach(armCommentSight);
    offCommentSightVisibility = bindActiveWindowListener((win) => win.document, 'visibilitychange', rearm);
    overlayCounter.addEventListener('change', rearm);
    offCommentSightOverlay = () => overlayCounter.removeEventListener('change', rearm);
    // time spent in another chat is no time in sight, though the crossfade may keep a card intersecting
    const onChatChanging = ({to}: {to: Chat}) => {
      clearCommentSightTimers();
      commentsWatched.forEach((target) => to?.bubbles?.chatInner.contains(target) && armCommentSight(target));
    };
    const appImManager = hotReloadGuard.appImManager;
    appImManager?.addEventListener('chat_changing', onChatChanging);
    offCommentSightChat = () => appImManager?.removeEventListener('chat_changing', onChatChanging);
    // the app moved to another window (Document PiP): what was in sight in the other one counts for nothing
    offCommentSightWindow = onAppWindowChange(() => {
      clearCommentSightTimers();
      commentSightShares.clear();
    });
  }

  commentsWatched.add(element);
  commentSight.observe(element);

  const observer = commentSight;
  return () => {
    if(commentSight !== observer || !commentsWatched.delete(element)) return;
    clearCommentSightTimer(element);
    commentSightShares.delete(element);
    observer.unobserve(element);
    if(!commentsWatched.size) stopCommentSight();
  };
}
