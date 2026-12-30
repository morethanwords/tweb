// @vitest-environment ./src/tests/domEnv.ts
import {catchError} from 'solid-js';
import {render} from 'solid-js/web';
import '@/tests/mocks/appImManagerUi';
import {mobileEnv} from '@/tests/mocks/userAgent';
import '@helpers/peerIdPolyfill';
import lang from '@/lang';
import {VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';
import contextMenuController from '@helpers/contextMenuController';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import getUserStatusString from '@components/wrappers/getUserStatusString';
import {AppImManager} from '@lib/appImManager';
import I18n, {i18n} from '@lib/langPack';
import HotReloadGuardProvider, {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import makePhoto from '@/tests/mocks/photo';
import type {StoryItem} from '@layer';

const mocks = vi.hoisted(() => ({fullPeer: undefined as any}));

vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <div>{props.children}</div>;
  Row.Icon = (): null => null;
  Row.Title = (props: any) => <div class="row-title">{props.children}</div>;
  Row.Subtitle = (props: any) => <div>{props.children}</div>;
  return {default: Row};
});
vi.mock('@stores/fullPeers', () => ({
  useFullPeer: () => () => mocks.fullPeer,
  getCachedFullPeer: () => mocks.fullPeer
}));
vi.mock('@hooks/usePeerTranslation', () => ({default: () => ({canTranslate: () => false})}));
vi.mock('@helpers/detectLanguageForTranslation', () => ({default: async(): Promise<undefined> => undefined}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let PeerProfile: typeof import('@components/peerProfile')['default'];
let reconcilePeer: typeof import('@stores/peers')['reconcilePeer'];

beforeAll(async() => {
  stubComponentGlobals();
  ({default: PeerProfile} = await import('@components/peerProfile'));
  const none = (): null => null;
  Object.assign(PeerProfile, {
    AutoAvatar: none,
    UnofficialWarning: none,
    PersonalChannel: none,
    BotMainApp: none,
    LinkedCommunity: none,
    BotVerification: none,
    BotPermissions: none,
    MainSection: () => <><PeerProfile.Bio /><PeerProfile.Birthday /></>
  });

  const {default: rootScope} = await import('@lib/rootScope');
  const {default: wrapRichText} = await import('@lib/richTextProcessor/wrapRichText');
  registerHotReloadGuard({rootScope, I18n, i18n, wrapRichText} as any);
  ({reconcilePeer} = await import('@stores/peers'));
  const {setAppStateSilent} = await import('@stores/appState');
  setAppStateSilent('appConfig', {whitelisted_domains: ['telegram.org']});
}, 120e3);

function renderProfile(peer: any, fullPeer: any) {
  const peerId = (peer.id as number).toPeerId(peer._ !== 'user');
  mocks.fullPeer = fullPeer;
  reconcilePeer(peerId, peer);
  const container = document.createElement('div');
  document.body.append(container);
  const dispose = render(() => (
    <HotReloadGuardProvider>
      <PeerProfile
        peerId={peerId}
        scrollable={{container} as any}
        setCollapsedOn={document.createElement('div')}
        slider={{} as any}
      />
    </HotReloadGuardProvider>
  ), container);
  onTestFinished(() => {
    dispose();
    container.remove();
  });
  return container.querySelector('.row-title')!;
}

describe('a link in the description, its site not among the known ones,', () => {
  const user = (id: number, pFlags: object = {}) => ({_: 'user', id, first_name: 'Ann', pFlags});
  const channel = (id: number, pFlags: object) => ({_: 'channel', id, title: 'News', pFlags});

  test.each([
    ['opens from a channel', channel(1, {broadcast: true}), true],
    ['opens from a bot', user(2, {bot: true}), true],
    ['opens from a person with Premium', user(3, {premium: true}), true],
    ['is plain text in a supergroup', channel(4, {megagroup: true}), false],
    ['is plain text in a group', {_: 'chat', id: 5, title: 'Friends', pFlags: {}}, false],
    ['is plain text of a person without Premium', user(6), false]
  ])('%s', (_, peer, isLink) => {
    const title = renderProfile(peer, {about: 'See https://example.com/about', pFlags: {}});
    expect(title.textContent).toBe('See https://example.com/about');
    expect(!!title.querySelector('a[href="https://example.com/about"]')).toBe(isLink);
  });
});

test.each([
  [8, false, 'lng_profile_block_bot'],
  [8, true, 'BotRestart'],
  [VERIFICATION_CODES_BOT_ID, false, undefined]
] as const)('profile action for bot %s, blocked=%s', (id, blocked, label) => {
  using _section = vi.spyOn(PeerProfile, 'MainSection').mockImplementation(PeerProfile.ContactActions);
  const title = renderProfile({_: 'user', id, pFlags: {bot: true}}, {pFlags: {blocked}});
  expect(title?.textContent).toBe(label);
});

test('a skipped story gets a profile preview only once its photo arrives', async() => {
  const {rootScope} = hotReloadGuard;
  const managers = rootScope.managers;
  const user = {_: 'user', id: 10, pFlags: {contact: true}};
  const info = document.createElement('div');
  const errors: Error[] = [];
  const avatar = vi.spyOn(PeerProfile, 'AutoAvatar').mockImplementation(() =>
    catchError(() => <PeerProfile.StoryPreviews info={info} />, (error) => errors.push(error)));
  const base = {date: 100, expire_date: 2e9, pFlags: {}};
  const photo = (id: number): StoryItem.storyItem => ({
    ...base, _: 'storyItem', id, media: {_: 'messageMediaPhoto', pFlags: {}, photo: makePhoto(id)}
  });
  rootScope.managers = makeAnsweringManagers({
    'appStoriesManager.getStealthMode': () => ({_: 'storiesStealthMode'}),
    'appStoriesManager.getPeerStories': () => ({
      _: 'peerStories', peer: {_: 'peerUser', user_id: user.id},
      stories: [photo(1), {...base, _: 'storyItemSkipped', id: 2}]
    })
  }) as any;
  onTestFinished(() => {
    avatar.mockRestore();
    rootScope.managers = managers;
  });

  renderProfile(user, {pFlags: {}});
  const previews = () => document.querySelectorAll('.profile-story-preview');
  await vi.waitFor(() => expect(errors.length || previews().length).toBeGreaterThan(0));
  expect(errors).toEqual([]);
  expect(previews()).toHaveLength(1);
  rootScope.dispatchEventSingle('story_update', {peerId: user.id.toPeerId(), story: photo(2)});
  expect(previews()).toHaveLength(2);
});

test('a birthday on February 29 with its year hidden is that day in an ordinary year', () => {
  vi.useFakeTimers({now: new Date(2026, 5, 15), toFake: ['Date']});
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const title = renderProfile(
    {_: 'user', id: 7, first_name: 'Ann', pFlags: {}},
    {pFlags: {}, birthday: {_: 'birthday', day: 29, month: 2}}
  );
  expect(title.textContent).toContain('29');
});

test.each([
  {minutesAgo: 119, format: 'h23', time: '13:01', rtl: false, compact: '1 hour ago'},
  {minutesAgo: 61, format: 'h12', time: '01:59 PM', rtl: true, compact: '1 hour ago'},
  {minutesAgo: 1, format: 'h23', time: '14:59', rtl: false, compact: '1 minute ago'},
  {minutesAgo: 0, format: 'h23', time: '15:00', rtl: false, compact: 'just now', appleMobile: false},
  {minutesAgo: 0, format: 'h23', time: '15:00', rtl: false, compact: 'just now', appleMobile: true}
] as const)('the profile shows $time when the compact status says $compact', async({minutesAgo, format, time, rtl, compact, appleMobile}) => {
  mobileEnv.isAppleMobile = !!appleMobile;
  await applyCachedLangPack('en', lang);
  const previousFormat = I18n.getTimeFormat();
  I18n.forceRTL(rtl);
  I18n.setTimeFormat(format, false);
  vi.useFakeTimers({now: new Date(2026, 11, 12, 15), toFake: ['Date']});
  const avatar = vi.spyOn(PeerProfile, 'AutoAvatar').mockImplementation(PeerProfile.SubtitleStatus);
  onTestFinished(() => {
    avatar.mockRestore();
    mobileEnv.isAppleMobile = false;
    vi.useRealTimers();
    I18n.forceRTL(undefined);
    I18n.setTimeFormat(previousFormat, false);
  });

  const was_online = Date.now() / 1000 - minutesAgo * 60;
  const user = {_: 'user', id: 8, pFlags: {}, status: {_: 'userStatusOffline', was_online}} as const;
  const appImManager = Object.assign(Object.create(AppImManager.prototype), {
    managers: {
      appUsersManager: {getUser: async() => user},
      appProfileManager: {getPeerTypings: async() => []}
    }
  });
  registerHotReloadGuard({appImManager});
  renderProfile(user, {pFlags: {}});
  expect(getUserStatusString(user).textContent).toBe(`last seen ${compact}`);
  await vi.waitFor(() => expect(document.querySelector('.profile-subtitle-status')?.textContent).toBe(`last seen today at ${time}`));
});

test.each([false, true])('Send a Gift in the profile of a channel accepting gifts: %s', async(accepts) => {
  const {rootScope, appImManager} = hotReloadGuard;
  const avatar = vi.spyOn(PeerProfile, 'AutoAvatar').mockImplementation(PeerProfile.Actions);
  const managers = rootScope.managers;
  rootScope.managers = {appNotificationsManager: {isPeerLocalMuted: async() => false}} as any;
  registerHotReloadGuard({appImManager: {} as AppImManager});
  onTestFinished(() => {
    contextMenuController.close();
    registerHotReloadGuard({appImManager});
    avatar.mockRestore();
    rootScope.managers = managers;
  });

  renderProfile(
    {_: 'channel', id: 9, title: 'News', pFlags: {broadcast: true}},
    {_: 'channelFull', id: 9, pFlags: accepts ? {stargifts_available: true} : {}}
  );
  const more = await vi.waitUntil(() => document.querySelector<HTMLElement>('.profile-actions .btn-menu-toggle'));
  simulateClickEvent(more);
  const menu = await vi.waitUntil(() => document.querySelector('.btn-menu.active'));
  expect(menu.textContent).toContain('ReportChat');
  expect(menu.textContent.includes('Chat.Menu.SendGift')).toBe(accepts);
});
