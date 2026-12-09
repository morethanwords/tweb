/*
 * The handshake picks its transport from what reaches the DC: an open WebSocket answers at once, a ping under way is
 * shared, and a ping that is over is no proof - its socket is closed, and WebSockets may have stopped working since.
 */
import {beforeEach, expect, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import {MTTransportController} from '@lib/mtproto/transports/controller';

let controller: MTTransportController;
let pings: ReturnType<typeof deferredPromise<{https: boolean, websocket: boolean}>>[];

beforeEach(() => {
  controller = new MTTransportController();
  pings = [];
  vi.spyOn(controller as any, '_pingTransports').mockImplementation(() => {
    const ping = deferredPromise<{https: boolean, websocket: boolean}>();
    pings.push(ping);
    return ping;
  });
});

test('a handshake during the app\'s own ping shares it', async() => {
  const first = controller.pingTransports();
  const second = controller.pingTransportsRecent();
  expect(pings.length).toBe(1);
  pings[0].resolve({https: true, websocket: true});
  expect(await first).toEqual({https: true, websocket: true});
  expect(await second).toEqual({https: true, websocket: true});
});

test('a ping that is over is not taken for a working WebSocket', async() => {
  const first = controller.pingTransports();
  pings[0].resolve({https: true, websocket: true});
  await first;

  const second = controller.pingTransportsRecent();
  expect(pings.length, 'pinged again').toBe(2);
  pings[1].resolve({https: true, websocket: false});
  expect(await second, 'HTTPS, as WebSockets stopped working').toEqual({https: true, websocket: false});
});

test('an open WebSocket answers at once', async() => {
  (controller as any).opened.set('websocket', 1);
  expect(await controller.pingTransportsRecent()).toEqual({https: false, websocket: true});
  expect(pings.length).toBe(0);
});
