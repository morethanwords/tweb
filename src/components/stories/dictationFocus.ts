import {Accessor, createEffect, on} from 'solid-js';
import Modes from '@config/modes';
import {bindActiveWindowListener} from '@helpers/appWindow';

export function followStoryReplyTarget(options: {
  isActive: Accessor<boolean>,
  storyId: Accessor<number>,
  input: {onTargetLeaving: () => void}
}) {
  createEffect(on(options.isActive, (active) => !active && options.input.onTargetLeaving(), {defer: true}));
  createEffect(on(options.storyId, () => options.input.onTargetLeaving(), {defer: true}));
}

export default function createStoryDictationFocus(options: {
  isFocused: () => boolean,
  setFocused: (focused: boolean) => void,
  cancelDictation: () => void,
  stopDictation: () => boolean,
  onClick: (e: MouseEvent) => void
}) {
  let focusedByDictation = false;
  let releasedByDictation = false;
  let unlistenClicks: () => void;
  const stopListening = () => {
    unlistenClicks?.();
    unlistenClicks = undefined;
  };

  return {
    onFocusSet() {
      stopListening();
      unlistenClicks = bindActiveWindowListener((win) => win.document, 'click', options.onClick, {capture: true});
    },
    onDictationChange(active: boolean) {
      if(active) {
        if(options.isFocused()) return;
        focusedByDictation = true;
        options.setFocused(true);
      } else if(focusedByDictation) {
        focusedByDictation = false;
        releasedByDictation = true;
        options.setFocused(false);
      }
    },
    onFocusTaken() {
      focusedByDictation = false;
    },
    isHeldByDictation() {
      return focusedByDictation;
    },
    /** Escape: with the keyboard layer it is the dictation's Stop first, then the focus lets go. Whether it was taken. */
    onEscape() {
      return !!Modes.a11y && options.stopDictation();
    },
    onFocusCleared() {
      stopListening();
      if(releasedByDictation) {
        releasedByDictation = false;
        return;
      }

      focusedByDictation = false;
      options.cancelDictation();
    },
    dispose: stopListening
  };
}

export function isStoryHeldByReply(storyContainer: ParentNode) {
  return !!storyContainer.querySelector('.chat-input.is-focused');
}
