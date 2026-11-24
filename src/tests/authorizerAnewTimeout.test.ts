/*
 * A permanent key made anew (the server forgot the old one) goes over a connection of its own, which has no deadline
 * of its own: a handshake that hears nothing is given up, its connection closed, and tried again; after the last try
 * the DC's check ends, so the temporary keys' retries go on instead of waiting for good.
 */
import {afterEach, expect, test, vi} from 'vitest';

vi.mock('@lib/mtproto/rsaKeysManager', () => ({default: {prepare: vi.fn()}}));
vi.mock('@lib/mtproto/transports/controller', () => ({default: {pingTransports: async() => ({websocket: true})}}));

import {Authorizer} from '@lib/mtproto/authorizer';

afterEach(() => {
  vi.useRealTimers();
});

test('gives up a key made anew whose handshake hears nothing, and closes each connection it tried', async() => {
  vi.useFakeTimers();
  const transports: {send: ReturnType<typeof vi.fn>, destroy: ReturnType<typeof vi.fn>}[] = [];
  const dcConfigurator = {
    chooseServer: vi.fn(() => {
      const transport = {send: vi.fn(() => new Promise(() => {})), destroy: vi.fn()};
      transports.push(transport);
      return transport;
    })
  };
  const authorizer = new Authorizer({timeManager: {generateId: () => '1'} as any, dcConfigurator: dcConfigurator as any});

  const settled = authorizer.auth(2, true).then(() => 'made', (err) => err);
  await vi.advanceTimersByTimeAsync(3 * 30e3 + 1);

  expect(await settled).toMatchObject({type: 'TIMEOUT'});
  expect(transports).toHaveLength(3);
  transports.forEach((transport) => expect(transport.destroy).toHaveBeenCalledOnce());
});
