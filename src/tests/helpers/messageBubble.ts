export function makeMessageBubble(peerId: PeerId, mid: number) {
  const bubble = document.createElement('div');
  bubble.classList.add('bubble');
  bubble.dataset.mid = '' + mid;
  bubble.dataset.peerId = '' + peerId;
  return bubble;
}

/** A peer's name put into `parent`, a bubble or a part of one. */
export function appendPeerName(parent: HTMLElement, peerId: PeerId) {
  const title = document.createElement('span');
  title.className = 'peer-title';
  title.dataset.peerId = '' + peerId;
  return parent.appendChild(title);
}
