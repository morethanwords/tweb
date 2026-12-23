/**
 * The playback controller as a player made in a test sees it: its settings at their defaults, its events never fired.
 * `vi.mock('@components/appMediaPlaybackController', () => import('@/tests/mocks/appMediaPlaybackController'))`
 */
export default {
  playbackRate: 1,
  muted: false,
  volume: 1,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn()
};
