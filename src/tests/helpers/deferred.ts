/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import deferredPromise from '@helpers/cancellablePromise';

export default function deferred<T = void>() {
  const promise = deferredPromise<T>();
  return {
    promise: promise as Promise<T>,
    resolve: (value: T) => promise.resolve(value),
    reject: (reason?: unknown) => promise.reject(reason)
  };
}
