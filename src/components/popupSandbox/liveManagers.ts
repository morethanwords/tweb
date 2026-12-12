import type {AppManagers, TabManagers} from '@lib/managers';
import type {ManagerCall} from './mockManagers';

/** Conservative on purpose: `read…` (`readHistory`) and `load…` are absent because they write. */
const READ_PREFIXES = /^(get|is|has|can|should|search|resolve|find|check|count|list|wrap|format)/;

/** Reads whose names miss the prefixes, measured from the stories' calls. `apiFileManager.download*` must stay: every image goes through it. */
const READ_METHODS = new Set([
  'apiFileManager.downloadMedia',
  'apiFileManager.downloadMediaURL',
  'appStickersManager.preloadAnimatedEmojiSticker',
  'appPeersManager.noForwards',
  'appTranslationsManager.translateText',
  'aiTonesManager.fetchExample',
  // This toggle counts readers of a local history cache. Unsubscribing can release the cache but leaves the account's messages intact.
  'appMessagesManager.toggleHistoryKeySubscription'
]);

export const isReadMethod = (manager: string, method: string) =>
  READ_PREFIXES.test(method) || READ_METHODS.has(`${manager}.${method}`);

export type LiveManagersController = {
  managers: AppManagers & TabManagers,
  calls: ManagerCall[],
  blocked: ManagerCall[],
  onBlocked?: (call: ManagerCall) => void,
  allowWrites: boolean
};

export function createLiveManagers(real: TabManagers): LiveManagersController {
  const calls: ManagerCall[] = [];
  const blocked: ManagerCall[] = [];

  const createManagerProxy = (source: any, manager: string) => new Proxy({} as any, {
    get: (target, method) => target[method] ??= (...args: any[]) => {
      const allowed = controller.allowWrites || isReadMethod(manager, method as string);
      const call: ManagerCall = {manager, method: method as string, args, handled: allowed};
      calls.push(call);

      if(!allowed) {
        blocked.push(call);
        controller.onBlocked?.(call);
        return Promise.resolve(undefined);
      }

      return source[manager][method](...args);
    }
  });

  const createRootProxy = (source: any) => new Proxy({} as any, {
    get: (target, manager) => {
      // `acknowledged` and `all` are sibling proxies, not managers — guard them the same way.
      if(manager === 'acknowledged' || manager === 'all') {
        return target[manager] ??= createRootProxy(source[manager]);
      }

      return target[manager] ??= createManagerProxy(source, manager as string);
    }
  });

  const controller: LiveManagersController = {
    managers: createRootProxy(real) as AppManagers & TabManagers,
    calls,
    blocked,
    allowWrites: false
  };

  return controller;
}
