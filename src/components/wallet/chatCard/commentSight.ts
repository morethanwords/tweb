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

/** a private comment in sight this long, ms, is about to be opened: what that needs is got ready (not one scrolled past) */
export const COMMENT_SIGHT = 1000;
/** how much of it in sight counts: half (a sliver at the edge is still `isIntersecting`) */
const COMMENT_SIGHT_SHARE = .5;

/**
 * the private comments waiting to be sighted: one observer for all of them, gone with the first sighting or the last
 * of them; how much of each is in sight, and the timer of each that is in sight enough
 */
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

/** the chat is not seen: its tab is hidden, or something covers it (the media viewer, a popup) */
function isChatUnseen() {
  return getAppWindow().document.visibilityState === 'hidden' || overlayCounter.isOverlayActive;
}

/** its whole time in sight starts anew: half of it at least, in a chat that is seen */
function armCommentSight(target: Element) {
  clearCommentSightTimer(target);
  if((commentSightShares.get(target) ?? 0) < COMMENT_SIGHT_SHARE || isChatUnseen()) {
    return;
  }

  const observer = commentSight;
  commentSightTimers.set(target, setAppWindowTimeout(() => {
    // * of the chat shown: one being left (still sliding out of sight) is not about to be opened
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

/** a private comment watched till it, or another, has stayed in sight (COMMENT_SIGHT); what it returns stops that */
export default function watchCommentSight(element: Element) {
  if(!commentSight) {
    const observer = commentSight = createAppWindowIntersectionObserver((entries) => {
      if(commentSight !== observer) return;
      for(const {target, intersectionRatio} of entries) {
        // * an answer that came for one let go of meanwhile (its card gone) says nothing
        if(!commentsWatched.has(target)) continue;
        commentSightShares.set(target, intersectionRatio);
        armCommentSight(target);
      }
    }, {threshold: COMMENT_SIGHT_SHARE});
    // * a tab out of sight sees nothing, nor a chat something covers: the timers stop, and start anew once it is seen
    const rearm = () => commentsWatched.forEach(armCommentSight);
    offCommentSightVisibility = bindActiveWindowListener((win) => win.document, 'visibilitychange', rearm);
    overlayCounter.addEventListener('change', rearm);
    offCommentSightOverlay = () => overlayCounter.removeEventListener('change', rearm);
    // * another chat shown, or this one again: the time counts anew from then, and only for what the chat shown holds
    // * (time spent in another chat is no time in sight, though the crossfade may keep a card intersecting meanwhile)
    const onChatChanging = ({to}: {to: Chat}) => {
      clearCommentSightTimers();
      commentsWatched.forEach((target) => to?.bubbles?.chatInner.contains(target) && armCommentSight(target));
    };
    const appImManager = hotReloadGuard.appImManager;
    appImManager?.addEventListener('chat_changing', onChatChanging);
    offCommentSightChat = () => appImManager?.removeEventListener('chat_changing', onChatChanging);
    // * the app moved to another window (Document PiP): what was in sight in the other one counts for nothing, the
    // * observer made there anew says what is in sight here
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
