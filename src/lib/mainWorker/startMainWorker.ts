/*
 * The MTProto worker is started by the first module the page evaluates (src/index.ts imports this one first), not
 * when apiManagerProxy is made: by then the whole entry has run, and the worker - its own start, its stores read -
 * could have been at work all that time. apiManagerProxy takes the worker started here and owns it from then on.
 * Nothing but the worker's address is needed for it, so this module imports next to nothing.
 */

import Modes from '@config/modes';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import {makeWorkerURL} from '@helpers/setWorkerProxy';
import {THREADED_WORKER_PROTOCOL_QUERY_PARAM, THREADED_WORKER_PROTOCOL_VERSION} from '@lib/threadedWorkerTypes';
// Importing the worker URL keeps this entrypoint inside Vite's worker pipeline;
// constructing a URL dynamically here would emit the source .ts file unchanged.
import MainWorkerURL from '@lib/mainWorker/index.worker.ts?worker&url';

export type MainWorker = SharedWorker | Worker;

function createMainWorker(): MainWorker {
  const workerUrl = makeWorkerURL(MainWorkerURL);
  workerUrl.searchParams.set(THREADED_WORKER_PROTOCOL_QUERY_PARAM, THREADED_WORKER_PROTOCOL_VERSION + '');
  return IS_SHARED_WORKER_SUPPORTED ?
    new SharedWorker(workerUrl, {type: 'module'}) :
    new Worker(workerUrl, {type: 'module'});
}

// * the worker in the page (`noWorker`) and the service worker's MTProto (`VITE_MTPROTO_SW`) have none to start, and a
// * PDF in a tab of its own reaches none (@config/pdfTabPage)
const early: {worker?: MainWorker} = {
  worker: import.meta.env.VITE_MTPROTO_SW || Modes.noWorker || IS_PDF_TAB_PAGE ? undefined : createMainWorker()
};

/** The worker started at the page's start, once; a new one after that */
export function takeMainWorker() {
  const worker = early.worker;
  early.worker = undefined;
  return worker || createMainWorker();
}
