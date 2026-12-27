/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {JSX} from 'solid-js';

import classNames from '@helpers/string/classNames';

import showTooltip from '@components/tooltip';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

type CurrentToast = {
  hide: () => void,
  closeOnPeerChange: boolean
};

let current: CurrentToast | undefined;
let isListenerSet = false;

/** Mounted on `.chat`, not inside `.bubbles`: that transformed stacking context would trap the toast below the topbar. */
export default function showChatToast(options: {
  textElement: HTMLElement | DocumentFragment,
  title?: HTMLElement,
  rightElement?: JSX.Element,
  icon?: Icon,
  class?: string,
  duration?: number,
  animation?: 'slide' | 'fade',
  closeOnPeerChange?: boolean,
  outlivesPopups?: boolean,
  onHide?: () => void
}) {
  current?.hide();

  if(!isListenerSet) {
    isListenerSet = true;
    hotReloadGuard.appImManager.addEventListener('peer_changed', () => {
      if(current?.closeOnPeerChange) {
        current.hide();
      }
    });
  }

  options.title?.classList.add('text-bold');

  const {close} = showTooltip({
    element: hotReloadGuard.appImManager.chat.container,
    container: hotReloadGuard.appImManager.chat.container,
    mountOn: hotReloadGuard.appImManager.chat.container,
    relative: true,
    vertical: 'top',
    class: classNames('chat-toast', `chat-toast--${options.animation ?? 'slide'}`, options.class),
    icon: options.icon,
    outlivesPopups: options.outlivesPopups,
    textElement: options.title ?? options.textElement,
    subtitleElement: options.title && options.textElement,
    rightElement: options.rightElement,
    onClose: () => {
      if(current === entry) {
        current = undefined;
      }

      options.onHide?.();
    }
  });

  const entry: CurrentToast = current = {
    hide: close,
    closeOnPeerChange: options.closeOnPeerChange ?? true
  };

  if(options.duration) {
    setTimeout(close, options.duration);
  }

  return {hide: close};
}

/** The `hide` of the toast shown now, which a toast that waits for its own takes for its identity */
export function shownChatToast() {
  return current?.hide;
}
