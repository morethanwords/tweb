type HistoryCallInfo = {
  target: object,
  method: string,
  args: any[],
  result: any,
  state: any
};

type SetInfo = {
  prop: PropertyKey,
  value: any,
  oldValue: any,
  state: any
};

type ObserveMethodsOptions = {
  methods: string[],
  onCallBefore?: () => void,
  onCall: (info: HistoryCallInfo) => void | any,
  onWrap?: (proxy: any) => void,
  key?: string
};

type ObserveObjectOptions = {
  onSet: (info: SetInfo) => void,
  observe?: {
    [key: string]: ObserveMethodsOptions
  }
};

export function wrapObject(obj: any, observing: ObserveMethodsOptions, stateProxy: any) {
  if(!obj || typeof(obj) !== 'object') return obj;

  if((obj as any).__wrapped) return obj;
  const wrappers = new Map<string | symbol, Function>();

  const proxy = new Proxy(obj, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver);

      if(
        typeof(v) === 'function' &&
        observing.methods.includes(String(prop))
      ) {
        let fn = wrappers.get(prop);
        if(!fn) {
          fn = function(...args: any[]) {
            observing.onCallBefore?.();
            const result = v.apply(target, args);
            const onCallResult = observing.onCall({
              target,
              method: String(prop),
              args,
              result,
              state: stateProxy
            });
            return onCallResult ?? result;
          };
          wrappers.set(prop, fn);
        }
        return fn;
      }
      return v;
    }
  });

  Object.defineProperty(proxy, '__wrapped', {
    value: true,
    enumerable: false,
    configurable: false,
    writable: false
  });

  observing.onWrap?.(proxy);

  return proxy;
}

export default function createObservedState<T extends object>(
  state: T,
  {onSet, observe}: ObserveObjectOptions
): T {
  const stateProxy: any = new Proxy(state as any, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);

      if(observe[prop as string]) {
        return wrapObject(value, observe[prop as string], stateProxy);
      }
      return value;
    },

    set(target, prop, value, receiver) {
      const oldValue = (() => {
        try {
          return Reflect.get(target, prop, receiver);
        } catch(err) {
          return undefined;
        }
      })();

      const nextValue =
        observe[prop as string] ? wrapObject(value, observe[prop as string], stateProxy) : value;

      const ok = Reflect.set(target, prop, nextValue, receiver);

      if(ok) {
        onSet?.({prop, value: nextValue, oldValue, state: stateProxy});
      }
      return ok;
    }
  });

  for(const key in observe) {
    observe[key as string].key = key;
    (state as any)[key] = wrapObject((state as any)[key], observe[key as string], stateProxy);
  }

  return stateProxy as T;
}
