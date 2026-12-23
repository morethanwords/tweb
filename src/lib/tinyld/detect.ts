import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';

// * The detector's model takes megabytes in its worker, on top of what a worker costs by itself, and
// * the questions come in bursts - the messages of a chat as it opens. The worker goes once nothing has
// * been asked of it for this long, and is made again for the next question.
export const DETECTOR_IDLE_TIMEOUT = 10_000;

let worker: Worker;
let promises: CancellablePromise<TranslatableLanguageISO>[];
let idleTimeout: ReturnType<typeof setTimeout>;

function terminateWorker() {
  idleTimeout = undefined;
  worker.terminate();
  worker = undefined;
}

export default function detectLanguage(text: string): Promise<TranslatableLanguageISO> {
  clearTimeout(idleTimeout);
  idleTimeout = undefined;

  if(!worker) {
    worker = new Worker(new URL('./tinyld.worker.ts', import.meta.url), {type: 'module'});
    worker.addEventListener('message', (e) => {
      const {lang} = e.data;
      const promise = promises.shift();
      promise.resolve(lang);
      if(!promises.length) {
        idleTimeout = setTimeout(terminateWorker, DETECTOR_IDLE_TIMEOUT);
      }
    });

    promises = [];
  }

  const deferred = deferredPromise<TranslatableLanguageISO>();
  promises.push(deferred);
  worker.postMessage({text});
  return deferred;
}
