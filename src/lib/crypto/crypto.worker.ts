import '@lib/polyfill';

import listenMessagePort from '@helpers/listenMessagePort';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import {cryptoMethodsRegistry} from '@lib/crypto/cryptoMethodsRegistry';
import ctx from '@environment/ctx';
import {IS_WORKER} from '@helpers/context';
import {readThreadMemory} from '@lib/debug/memoryStats';

console.log('CryptoWorker start');

const handOutPort = (source: MessageEventSource) => {
  const channel = new MessageChannel();
  cryptoMessagePort.attachPort(channel.port1);
  // * whoever takes the other end (a tab's MTProto worker) learns by this lock that the worker is gone: the browser
  // * ends a shared worker with the last tab connected to it, and a port says nothing of it - what was sent there
  // * would wait for good. One lock for the worker, not one a port: most of the ports it hands out are never taken
  cryptoMessagePort.tellLifeLock(channel.port1);
  cryptoMessagePort.invokeVoid('port', undefined, source, [channel.port2]);
};

cryptoMessagePort.addMultipleEventsListeners({
  invoke: ({method, args}) => {
    // @ts-ignore
    const result: any = cryptoMethodsRegistry[method](...args);
    return result;
  },

  handOutPort: (_, source) => handOutPort(source),

  terminate: () => {
    ctx.close();
  },

  memoryStats: () => readThreadMemory('crypto'),

  port: (_, __, event) => {
    cryptoMessagePort.attachPort(event.ports[0]);
  }
});

// Skipped in Modes.noWorker: the proxy imports this module into the main thread, and cryptoMessagePort.invokeCryptoNew
// short-circuits same-realm callers.
if(IS_WORKER && typeof(MessageChannel) !== 'undefined') listenMessagePort(cryptoMessagePort, handOutPort);
