vi.mock('@lib/rootScope', async() => ({
  default: (await import('@/tests/helpers/storiesRootScope')).default({
    appStoriesManager: {getStealthMode: () => Promise.reject({type: 'MIDDLEWARE'})}
  })
}));
vi.mock('@components/popups/featureDetails', () => ({default: vi.fn()}));

import rootScope from '@lib/rootScope';
import showFeatureDetailsPopup from '@components/popups/featureDetails';
import showStoriesStealthModePopup from '@components/popups/storiesStealthMode';

test('a stealth mode popup that could not load leaves nothing listening to the clock', async() => {
  const listening = () => (rootScope as any).listeners.server_time_offset?.size ?? 0;
  const before = listening();
  await expect(showStoriesStealthModePopup()).rejects.toEqual({type: 'MIDDLEWARE'});

  expect(showFeatureDetailsPopup).not.toHaveBeenCalled();
  expect(listening()).toBe(before);
});
