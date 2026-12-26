import type {ConnectionType} from '@lib/mtproto/dcConfigurator';
import type {DcId} from '@types';

async function setup(origin?: string) {
  vi.stubEnv('VITE_MTPROTO_ORIGIN', origin);
  // the addresses depend on these too, and a build of one's own may set them otherwise
  vi.stubEnv('VITE_TEST_DC', '');
  vi.stubEnv('VITE_MTPROTO_HAS_WS', '1');
  vi.stubEnv('VITE_MTPROTO_HAS_HTTP', '1');
  vi.resetModules();
  const {DcConfigurator, constructTelegramWebSocketUrl} = await import('@lib/mtproto/dcConfigurator');
  const dcConfigurator = new DcConfigurator();

  return {
    socketUrl: constructTelegramWebSocketUrl,
    httpUrl: (dcId: DcId, connectionType: ConnectionType) =>
      (dcConfigurator.chooseServer(dcId, connectionType, 'https', false) as any).url
  };
}

const TELEGRAM = [
  'wss://kws2.web.telegram.org/apiws',
  'wss://kws4-1.web.telegram.org/apiws_premium',
  'https://venus.web.telegram.org/apiw1',
  'https://flora-1.web.telegram.org/apiw1'
];

const RELAY = [
  'wss://relay.example.com/2/apiws',
  'wss://relay.example.com/4-1/apiws_premium',
  'https://relay.example.com/2/apiw1',
  'https://relay.example.com/5-1/apiw1'
];

const LOCAL_RELAY = [
  'ws://localhost:9000/2/apiws',
  'ws://localhost:9000/4-1/apiws_premium',
  'http://localhost:9000/2/apiw1',
  'http://localhost:9000/5-1/apiw1'
];

describe('the addresses the app connects to', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([
    {origin: undefined, name: 'Telegram\'s own with no origin set', urls: TELEGRAM},
    {origin: '', name: 'Telegram\'s own with an empty origin', urls: TELEGRAM},
    {origin: 'https://relay.example.com', name: 'all on the origin that is set', urls: RELAY},
    {origin: 'https://relay.example.com/', name: 'the same with a slash after the origin', urls: RELAY},
    {origin: 'http://localhost:9000', name: 'plain ones on a local relay without TLS', urls: LOCAL_RELAY}
  ])('are $name', async({origin, urls}) => {
    const {socketUrl, httpUrl} = await setup(origin);

    expect([
      socketUrl(2, 'client'),
      socketUrl(4, 'download', true),
      httpUrl(2, 'client'),
      httpUrl(5, 'upload')
    ]).toEqual(urls);
  });

  it('are never made of a DC that does not exist', async() => {
    const {socketUrl, httpUrl} = await setup('https://relay.example.com');

    expect(() => socketUrl('1.evil.com/' as any, 'client')).toThrow();
    expect(() => httpUrl(6 as DcId, 'client')).toThrow();
  });
});
