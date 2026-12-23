import {IS_PREVIEW, IS_SANDBOX_PAGE} from '@config/debug';

// The preview tab runs hidden and Chrome throttles its timers to one wake-up a minute, stalling every setTimeout-driven flow, so under the preview flag every window timer is re-driven by a tiny inline worker (workers are exempt). Page Visibility is spoofed to 'visible' too. Must be imported before any other module so nothing captures the native timers.
if((IS_PREVIEW || IS_SANDBOX_PAGE) && typeof(window) !== 'undefined') {
  type StoredTimer = {callback: (...args: any[]) => void, args: any[], isInterval?: boolean};

  const workerSource = `
    var timers = {};
    onmessage = function(e) {
      var d = e.data;
      if(d.type === 'timeout') timers[d.id] = setTimeout(function() { delete timers[d.id]; postMessage(d.id); }, d.delay);
      else if(d.type === 'interval') timers[d.id] = setInterval(function() { postMessage(d.id); }, d.delay);
      else if(d.type === 'clear') { clearTimeout(timers[d.id]); clearInterval(timers[d.id]); delete timers[d.id]; }
    };
  `;

  const workerUrl = URL.createObjectURL(new Blob([workerSource], {type: 'application/javascript'}));
  const worker = new Worker(workerUrl);
  URL.revokeObjectURL(workerUrl);
  const timers = new Map<number, StoredTimer>();
  let autoIncrement = 0;

  const set = (type: 'timeout' | 'interval', callback: StoredTimer['callback'], delay: number, args: any[]) => {
    const id = ++autoIncrement;
    timers.set(id, {callback, args, isInterval: type === 'interval'});
    worker.postMessage({type, id, delay: delay || 0});
    return id;
  };

  const clear = (id: number) => {
    if(!timers.delete(id)) {
      return;
    }

    worker.postMessage({type: 'clear', id});
  };

  worker.addEventListener('message', (e) => {
    const id = e.data as number;
    const timer = timers.get(id);
    if(!timer) {
      return;
    }

    if(!timer.isInterval) {
      timers.delete(id);
    }

    if(typeof(timer.callback) === 'function') {
      timer.callback(...timer.args);
    }
  });

  window.setTimeout = ((callback: StoredTimer['callback'], delay?: number, ...args: any[]) => set('timeout', callback, delay, args)) as any;
  window.setInterval = ((callback: StoredTimer['callback'], delay?: number, ...args: any[]) => set('interval', callback, delay, args)) as any;
  window.clearTimeout = window.clearInterval = clear as any;

  window.requestIdleCallback = ((callback: IdleRequestCallback) => {
    return window.setTimeout(() => callback({didTimeout: false, timeRemaining: () => 50} as IdleDeadline), 1);
  }) as any;
  window.cancelIdleCallback = clear as any;

  const defineGetter = (object: any, property: string, value: any) => {
    try {
      Object.defineProperty(object, property, {get: () => value, configurable: true});
    } catch{}
  };

  defineGetter(document, 'hidden', false);
  defineGetter(document, 'visibilityState', 'visible');
  document.hasFocus = () => true;

  const swallowEvent = (e: Event) => e.stopImmediatePropagation();
  document.addEventListener('visibilitychange', swallowEvent, true);
  window.addEventListener('visibilitychange', swallowEvent, true);

  // * Chrome defers raster decoding in hidden tabs, so img.decode() never
  // * resolves there — wait for the load event instead
  HTMLImageElement.prototype.decode = function() {
    return new Promise<void>((resolve, reject) => {
      if(this.complete) {
        if(this.naturalWidth) resolve();
        else reject(new DOMException('broken image', 'EncodingError'));
        return;
      }

      this.addEventListener('load', () => resolve(), {once: true});
      this.addEventListener('error', () => reject(new DOMException('broken image', 'EncodingError')), {once: true});
    });
  };
}

export {};
