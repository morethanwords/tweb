import '@helpers/peerIdPolyfill';
import showPinMessagePopup from '@components/popups/unpinMessage';

const popup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/peer', () => ({default: popup}));
vi.mock('@components/popups/indexTsx', () => ({addCancelButton: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => 'Anna'}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1, managers: {
  appPeersManager: {canPinMessage: async() => true}
}}}));

test('pinning for the other person requires opting in', async() => {
  await showPinMessagePopup((2).toPeerId(false), 42);
  const [checkbox] = popup.mock.calls[0][1].checkboxes;
  expect(checkbox.text).toBe('PinAlsoFor');
  expect(!!checkbox.checked).toBe(false);
});
