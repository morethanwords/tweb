import type {Managers} from '@appManagers/createManagers';
import type {AckedResult} from '@lib/superMessagePort';
import {ModifyFunctionsToAsync} from '@types';
import apiManagerProxy from '@lib/apiManagerProxy';
import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
import {AccountSession, getAccountSession, getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';
import noop from '@helpers/noop';
import {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';
import {hotListen} from '@helpers/hotModule';

const DEBUG_MANAGER_REQUESTS: {[managerName: string]: Set<string>} = {
};

function isProxyIntrospectionProperty(property: PropertyKey) {
  return typeof(property) === 'symbol' || property === 'then' || property === 'toJSON';
}

const DROPPED_RESULT = Symbol('droppedResult');

// * with no stack, in debug too: they come by the hundred with a lock, and the dev server traces the stack of each one
// * nobody awaits (`unhandledrejection`) for half a second
function makeDroppedError() {
  return {type: 'MIDDLEWARE', [DROPPED_RESULT]: true} as unknown as ApiError;
}

// A result arriving after whoever asked is gone (account switched, screen destroyed) is rejected like a dropped middleware, errors too: acted on, they would carry the action on. The request was sent all the same
function dropIfGone<T>(promise: Promise<T>, isGone: () => boolean): Promise<T> {
  return promise.then((result) => {
    if(isGone()) {
      throw makeDroppedError();
    }

    return result;
  }, (err) => {
    throw isGone() ? makeDroppedError() : err;
  });
}

// in-flight requests reject for anyone awaiting; a fire-and-forget call has nobody, which is expected: kept out of the console
hotListen(import.meta.hot, window, 'unhandledrejection', (e: PromiseRejectionEvent) => {
  // * PORT_DISCONNECTED: asked of the worker a lock has put another in place of (`abandonPort`)
  if(e.reason?.[DROPPED_RESULT] || e.reason?.type === 'PORT_DISCONNECTED') {
    e.preventDefault();
  }
});

type ProxyOwner = {
  account?: ActiveAccountNumber | (() => ActiveAccountNumber),
  isAlive?: () => boolean,
  refuseWhenGone?: boolean
};

function createProxy(
  name: string,
  owner: ProxyOwner,
  ack?: boolean
) {
  const proxy = new Proxy({}, {
    get: (target, p, receiver) => {
      if(isProxyIntrospectionProperty(p)) return undefined;

      // @ts-ignore

      return (...args: any[]) => {
        const {account, isAlive} = owner;
        const session = typeof(account) === 'function' && getAccountSession();
        const isGone = session ? () => session.ended : isAlive && (() => !isAlive());
        // * the tab's own session is over as it asks: the client is locked (`endAccountSession`)
        if((owner.refuseWhenGone || session) && isGone?.()) {
          console.debug('[managers] not sent: its account session is over', `${name}.${p as string}`);
          return Promise.reject(makeDroppedError());
        }

        let promise = apiManagerProxy.invoke('manager', {
          name,
          method: p as string,
          args,
          accountNumber: session ? session.accountNumber : account as ActiveAccountNumber
        }, ack as any);

        if(DEBUG) {
          if(DEBUG_MANAGER_REQUESTS[name]?.has(p as any)) {
            console.warn('manager request', name, p, args, ack);
          }
        }

        if(isGone && ack) {
          promise = promise.then((acked: AckedResult<any>) => {
            if(isGone()) {
              // an error of the acknowledgement's aftermath must not be left unhandled
              Promise.resolve(acked.result).catch(noop);
              throw makeDroppedError();
            }

            return {...acked, result: dropIfGone(acked.result, isGone)};
          }, (err) => {
            throw isGone() ? makeDroppedError() : err;
          });
        } else if(isGone) {
          promise = dropIfGone(promise, isGone);
        }

        return promise;

        // @ts-ignore
      };
    }
  });

  return proxy;
}

type AcknowledgedManager<T> = {
  [key in keyof T]: T[key] extends (...args: infer A) => infer R ? (...args: A) => Promise<AckedResult<Awaited<R>>> : never
};

type AllManager<T> = {
  [key in keyof T]: T[key] extends (...args: infer A) => infer R ? (...args: A) => Promise<Array<Awaited<R>>> : never
};

type T = Managers;
export type ProxiedManagers = {
  [name in keyof T]: ModifyFunctionsToAsync<T[name]>;
};

export type AcknowledgedManagers = {
  [name in keyof T]: AcknowledgedManager<T[name]>;
};

export type AllManagers = {
  [name in keyof T]: AllManager<T[name]>;
};

type CombinedManagers = ProxiedManagers & {
  acknowledged: AcknowledgedManagers,
  all: AllManagers
};

declare const boundToAccount: unique symbol;
declare const followsTabAccount: unique symbol;

export type BoundManagers = CombinedManagers & {readonly [boundToAccount]: true};

/** The tab's own managers, following whichever account it shows. Kept by what lives as long as the tab; anything else takes bound ones (bindManagersToSession) */
export type TabManagers = CombinedManagers & {readonly [followsTabAccount]: true};

function createProxyProxy(proxied: any, owner: ProxyOwner, ack?: boolean) {
  return new Proxy(proxied, {
    get: (target, p, receiver) => {
      if(isProxyIntrospectionProperty(p)) return undefined;

      // @ts-ignore
      return target[p] ??= createProxy(p as string, owner, ack);
    }
  });
}

function createCombinedManagers(owner: ProxyOwner): CombinedManagers {
  const managers: CombinedManagers = createProxyProxy({}, owner, false);
  managers.acknowledged = createProxyProxy({}, owner, true);
  managers.all = createProxyProxy({}, {...owner, account: undefined}, false);
  return managers;
}

/** Managers bound to one account for good, whichever account the tab shows. `isAlive`: what comes back once the UI is gone is dropped; `refuseWhenGone`: nothing more is sent then */
export function createProxiedManagersForAccount(accountNumber: ActiveAccountNumber, isAlive?: () => boolean, refuseWhenGone?: boolean) {
  return createCombinedManagers({account: accountNumber, isAlive, refuseWhenGone}) as BoundManagers;
}

MOUNT_CLASS_TO.createProxiedManagersForAccount = createProxiedManagersForAccount;

const accountManagers: {[accountNumber in ActiveAccountNumber]?: BoundManagers} = {};

export function getAccountManagers(accountNumber: ActiveAccountNumber) {
  return accountManagers[accountNumber] ??= createProxiedManagersForAccount(accountNumber);
}

/** The managers of `accountNumber` when the tab shows another account; nothing when it is the tab's own */
export function getOtherAccountManagers(accountNumber: ActiveAccountNumber) {
  if(!accountNumber || accountNumber === getCurrentAccount()) {
    return;
  }

  return getAccountManagers(accountNumber);
}

const sessionManagers: WeakMap<AccountSession, BoundManagers> = new WeakMap();

function getSessionManagers() {
  const session = getAccountSession();
  let managers = sessionManagers.get(session);
  if(!managers) {
    managers = createCombinedManagers({
      account: session.accountNumber,
      isAlive: () => !session.ended,
      refuseWhenGone: true
    }) as BoundManagers;
    const ownSession = managers;
    registerAccountBinder(managers, {bind: createProxiedManagersForAccount, session: () => ownSession, of: session});
    sessionManagers.set(session, managers);
  }

  return managers;
}

let proxied: TabManagers;
export default function getProxiedManagers() {
  if(!proxied) {
    proxied = createCombinedManagers({account: getCurrentAccount}) as TabManagers;
    registerAccountBinder(proxied, {bind: createProxiedManagersForAccount, session: getSessionManagers});
  }

  return proxied;
}
