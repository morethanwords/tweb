// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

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
let HotReloadGuardProvider: typeof import('@lib/solidjs/hotReloadGuardProvider')['default'];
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

  const provider = await import('@lib/solidjs/hotReloadGuardProvider');
  HotReloadGuardProvider = provider.default;
  const {default: rootScope} = await import('@lib/rootScope');
  const {default: I18n, i18n} = await import('@lib/langPack');
  const {default: wrapRichText} = await import('@lib/richTextProcessor/wrapRichText');
  provider.registerHotReloadGuard({rootScope, I18n, i18n, wrapRichText} as any);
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
