import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';

export type DeferredCall = {params: any, deferred: CancellablePromise<any>};

export default function createDeferredCalls() {
  const calls: DeferredCall[] = [];
  const invokeApi = vi.fn((_method: string, params?: any) => {
    const deferred = deferredPromise<any>();
    calls.push({params, deferred});
    return deferred;
  });

  return {calls, invokeApi};
}
