/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import PeerTitle from '@components/peerTitle';

export default function ButtonMenuPeerText(peerId: PeerId, subtitle: Node | string, title?: HTMLElement) {
  const container = document.createElement('span');
  container.classList.add('btn-menu-item-peer');

  title ||= new PeerTitle({
    peerId,
    dialog: false
  }).element;
  title.classList.add('btn-menu-item-peer-title');

  const subtitleElement = document.createElement('span');
  subtitleElement.classList.add('btn-menu-item-peer-subtitle');
  subtitleElement.append(subtitle);

  container.append(title, subtitleElement);
  return container;
}
