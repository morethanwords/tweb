import {getWindowClients} from '@helpers/context';
import {IS_BETA} from '@config/debug';

import {logger, LogTypes} from '@lib/logger';


const logMtprotoBug = logger('SW-mtproto-bug', LogTypes.None);

type Args = {
  connectedWindows: Map<string, WindowClient>;
  onWindowConnected: (source: WindowClient, from: string) => void;
};

export function watchMtprotoOnDev({connectedWindows, onWindowConnected}: Args) {
  if(IS_BETA) setInterval(() => {
    logMtprotoBug.debug('checking');

    if(!connectedWindows.size) {
      getWindowClients().then((windowClients) => {
        logMtprotoBug.debug(`got ${windowClients.length} windows`);

        windowClients.forEach((windowClient) => {
          onWindowConnected(windowClient, 'watchMtprotoOnDev');
        });
      });
    } else {
      logMtprotoBug.debug('has-windows');
    }
  }, 2e3);
}
