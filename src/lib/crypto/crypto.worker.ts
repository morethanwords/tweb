import '@lib/polyfill';

import listenMessagePort from '@helpers/listenMessagePort';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import {cryptoMethodsRegistry} from '@lib/crypto/cryptoMethodsRegistry';
import ctx from '@environment/ctx';
import {IS_WORKER} from '@helpers/context';
import {readThreadMemory} from '@lib/debug/memoryStats';

console.log('CryptoWorker start');

cryptoMessagePort.addMultipleEventsListeners({
  invoke: ({method, args}) => {
    // @ts-ignore
    const result: any = cryptoMethodsRegistry[method](...args);
    return result;
  },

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
if(IS_WORKER && typeof(MessageChannel) !== 'undefined') listenMessagePort(cryptoMessagePort, (source) => {
  const channel = new MessageChannel();
  cryptoMessagePort.attachPort(channel.port1);
  cryptoMessagePort.invokeVoid('port', undefined, source, [channel.port2]);
});
