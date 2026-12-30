// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import appNavigationController from '@components/appNavigationController';
import {createStoriesViewerWithStory} from '@components/stories/viewer';
import styles from '@components/stories/viewer.module.scss';
import rootScope from '@lib/rootScope';
import {setAppSettingsSilent} from '@stores/appSettings';
import apiManagerProxy from '@lib/apiManagerProxy';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import referencePhoto from '@/tests/helpers/referencePhoto';

vi.hoisted(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  window.matchMedia = () => ({matches: false, addEventListener() {}, addListener() {}}) as any;
});
vi.mock('@components/avatarNew', async() => ({AvatarNew: (await import('@/tests/mocks/avatarNew')).avatarNew}));
vi.mock('@components/wrappers/photo', () => ({default: async() => ({images: {}, loadPromises: {}})}));

const links = ['@exampleuser', 'https://example.org', '#travel'];
const caption = 'Фото ' + links.join(' ');

it.each([
  {author: 'ordinary', pFlags: {}, expected: []},
  {author: 'Premium', pFlags: {premium: true}, expected: links},
  {author: 'verified', pFlags: {verified: true}, expected: links}
] as const)('story caption links for $author authors', async({pFlags, expected}) => {
  const peerId = 123;
  rootScope.myId = peerId;
  setAppSettingsSilent({seenTooltips: {storyReactions: true}});
  vi.spyOn(apiManagerProxy, 'getPeer').mockReturnValue({_: 'user', id: peerId, pFlags});
  rootScope.managers = makeAnsweringManagers({
    'appStoriesManager.getStealthMode': () => ({_: 'storiesStealthMode'}),
    'apiManager.getServerTimeOffset': () => 0
  }) as any;

  const date = Math.floor(Date.now() / 1000);
  createStoriesViewerWithStory({
    peerId,
    storyItem: {
      _: 'storyItem', id: 7, pFlags: {public: true}, date, expire_date: date + 86400,
      caption, entities: [],
      media: {_: 'messageMediaPhoto', pFlags: {}, photo: referencePhoto('456', [])}
    }
  });

  try {
    const cell = await vi.waitUntil(() => document.querySelector(`.${styles.isReady} .${styles.ViewerStoryCaptionTextCell}`));
    expect(cell.textContent).toBe(caption);
    expect([...cell.querySelectorAll('a')].map((link) => link.textContent)).toEqual(expected);
  } finally {
    appNavigationController.back('stories');
    vi.restoreAllMocks();
  }
});
