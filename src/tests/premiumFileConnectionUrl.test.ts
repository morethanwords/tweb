import EventListenerBase from '@helpers/eventListenerBase';
import lastItem from '@helpers/array/lastItem';
import noop from '@helpers/noop';
import TcpObfuscated from '@lib/mtproto/transports/tcpObfuscated';
import HTTP from '@lib/mtproto/transports/http';
import {constructTelegramWebSocketUrl} from '@lib/mtproto/dcConfigurator';
import FakeConnection from '@/tests/helpers/fakeConnection';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import type {DcId} from '@types';

// Premium has file connections of its own address. When it starts or ends, the file connections move: only those
// connected at that moment did - one closed and waiting to connect again (a dropped socket, its retry a few seconds
// away) went back to the address it had. After Premium ended that is the Premium address, which turns the account
// away (MTPROTO_CLUSTER_INVALID), and the request is asked again every second, for good.

// * a socket closing would otherwise send the controller pinging the real servers
vi.mock('@lib/mtproto/transports/controller', async() => {
  const {default: noop} = await import('@helpers/noop');
  return {default: {setTransportOpened: noop, setTransportClosed: noop, addEventListener: noop}};
});

const DC_ID = 2 as DcId;

async function setup(premium: boolean) {
  FakeConnection.instances.length = 0;
  const rootScope = new EventListenerBase<{premium_toggle: (isPremium: boolean) => void}>() as any;
  rootScope.premium = premium;
  const {apiManager} = await makeAccountApiManager(1, {
    rootScope,
    appStateManager: {getState: () => new Promise(noop)},
    apiUpdatesManager: {addMultipleEventsListeners: noop}
  });
  (apiManager as any).after();

  // * a download connection of the account, as Premium had it
  const transport = new TcpObfuscated(FakeConnection, DC_ID, constructTelegramWebSocketUrl(DC_ID, 'download', premium), '', 0);
  (apiManager as any).cachedNetworkers = {websocket: {download: {[DC_ID]: [{transport}]}}};

  const togglePremium = (isPremium: boolean) => {
    rootScope.premium = isPremium;
    rootScope.dispatchEvent('premium_toggle', isPremium);
  };

  return {apiManager, transport, togglePremium};
}

const lastConnection = () => lastItem(FakeConnection.instances);

describe('a file connection when Premium ends', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves to the address without Premium when it is connected', async() => {
    const {transport, togglePremium} = await setup(true);

    togglePremium(false);

    expect(lastConnection().url).toBe(constructTelegramWebSocketUrl(DC_ID, 'download', false));
    transport.destroy();
  });

  it('connects again to the address without Premium when it was waiting to', async() => {
    const {transport, togglePremium} = await setup(true);
    // * the socket dropped: the transport connects again once its retry comes
    lastConnection().dispatchEvent('close');
    const connections = FakeConnection.instances.length;

    togglePremium(false);
    await vi.runOnlyPendingTimersAsync();

    expect(FakeConnection.instances.length).toBe(connections + 1);
    expect(lastConnection().url).toBe(constructTelegramWebSocketUrl(DC_ID, 'download', false));
    transport.destroy();
  });

  it('connects to the Premium address again when Premium starts while it was waiting to', async() => {
    const {transport, togglePremium} = await setup(false);
    lastConnection().dispatchEvent('close');

    togglePremium(true);
    await vi.runOnlyPendingTimersAsync();

    expect(lastConnection().url).toBe(constructTelegramWebSocketUrl(DC_ID, 'download', true));
    transport.destroy();
  });

  it('moves when an upload over HTTP is in the list of the sockets before it (Safari\'s uploads), which has no address to move', async() => {
    const {apiManager, transport, togglePremium} = await setup(true);
    // * the account went over to sockets with Safari's upload connection, which stays HTTP (changeTransportType)
    const upload = new HTTP(DC_ID, 'https://upload.example/apiw1', '');
    (apiManager as any).cachedNetworkers.websocket = {upload: {[DC_ID]: [{transport: upload}]}, download: {[DC_ID]: [{transport}]}};

    togglePremium(false);

    expect(lastConnection().url).toBe(constructTelegramWebSocketUrl(DC_ID, 'download', false));
    transport.destroy();
  });

  it('leaves an idle one closed, and it connects to the address without Premium when it is needed', async() => {
    const {transport, togglePremium} = await setup(true);
    // * closed for want of work, not to be connected again until there is some
    transport.setAutoReconnect(false);
    transport.close();
    const connections = FakeConnection.instances.length;

    togglePremium(false);
    await vi.runOnlyPendingTimersAsync();
    expect(FakeConnection.instances.length).toBe(connections);

    transport.setAutoReconnect(true);
    expect(FakeConnection.instances.length).toBe(connections + 1);
    expect(lastConnection().url).toBe(constructTelegramWebSocketUrl(DC_ID, 'download', false));
    transport.destroy();
  });
});
