import {ConnectionStatus} from '@lib/mtproto/connectionStatus';

const mocks = vi.hoisted(() => ({status: {} as Record<string, {status: number}>}));

vi.mock('@lib/rootScope', () => ({default: {managers: {
  apiManager: {getBaseDcId: async() => 2},
  rootScope: {getConnectionStatus: async() => mocks.status}
}}}));

import isMediaNetworkError from '@helpers/isMediaNetworkError';

const mediaError = (code: number) => ({code, message: ''}) as MediaError;

test.each([
  ['a part refused while it played', mediaError(2), ConnectionStatus.Connected, true],
  ['a file that cannot be decoded, offline', mediaError(3), ConnectionStatus.Closed, false],
  ['the first part refused, offline', mediaError(4), ConnectionStatus.Closed, true],
  ['the first part refused, connecting again', mediaError(4), ConnectionStatus.Connecting, true],
  ['the source dropped after the refusal, offline', null, ConnectionStatus.TimedOut, true],
  ['a format the browser does not know, online', mediaError(4), ConnectionStatus.Connected, false],
  ['the source dropped after such a file, online', null, ConnectionStatus.Connected, false]
])('%s: is it the network', async(_, error, status, expected) => {
  // another data center's connection says nothing: an idle one is closed
  mocks.status = {'NET-2': {status}, 'NET-4': {status: ConnectionStatus.Closed}};
  expect(await isMediaNetworkError(error, 'stream/1')).toBe(expected);
});

test('a file that is here whole does not fail for want of a connection', async() => {
  mocks.status = {'NET-2': {status: ConnectionStatus.Closed}};
  expect(await isMediaNetworkError(mediaError(4), 'blob:1')).toBe(false);
});
