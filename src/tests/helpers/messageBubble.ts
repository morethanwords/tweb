export function makeMessageBubble(peerId: PeerId, mid: number) {
  const bubble = document.createElement('div');
  bubble.classList.add('bubble');
  bubble.dataset.mid = '' + mid;
  bubble.dataset.peerId = '' + peerId;
  return bubble;
}
