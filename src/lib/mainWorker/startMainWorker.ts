// Started by the first module the page evaluates (src/index.ts imports this one first), not when apiManagerProxy is made: by then the whole entry has run and the worker could have been at work all that time. Imports next to nothing

import Modes from '@config/modes';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import {makeWorkerURL} from '@helpers/setWorkerProxy';
import {THREADED_WORKER_PROTOCOL_QUERY_PARAM, THREADED_WORKER_PROTOCOL_VERSION} from '@lib/threadedWorkerTypes';
// Importing the worker URL keeps this entrypoint inside Vite's worker pipeline; a dynamically constructed URL would emit the source .ts file unchanged
import MainWorkerURL from '@lib/mainWorker/index.worker.ts?worker&url';

export type MainWorker = SharedWorker | Worker;

// the name of the last lock, which the worker's is: one that closes for a lock is still given out by its address for a while, and never answers
const NAME_KEY = 'tweb-worker-name';
let name = '';
try {
  name = localStorage.getItem(NAME_KEY) || '';
} catch(err) {}

export function getMainWorkerName() {
  return name;
}

/** Whether `lock` is the last one: of two at once every tab goes to the worker of the later */
export function takeMainWorkerName(lock: string) {
  if(lock <= name) {
    return false;
  }

  name = lock;
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch(err) {}
  return true;
}

function createMainWorker(): MainWorker {
  const workerUrl = makeWorkerURL(MainWorkerURL);
  workerUrl.searchParams.set(THREADED_WORKER_PROTOCOL_QUERY_PARAM, THREADED_WORKER_PROTOCOL_VERSION + '');
  return IS_SHARED_WORKER_SUPPORTED ?
    new SharedWorker(workerUrl, {type: 'module', name}) :
    new Worker(workerUrl, {type: 'module', name});
}

// * the worker in the page (`noWorker`) and the service worker's MTProto (`VITE_MTPROTO_SW`) have none to start, and a
// * PDF in a tab of its own reaches none (@config/pdfTabPage)
const early: {worker?: MainWorker} = {
  worker: import.meta.env.VITE_MTPROTO_SW || Modes.noWorker || IS_PDF_TAB_PAGE ? undefined : createMainWorker()
};

export function takeMainWorker() {
  const worker = early.worker;
  early.worker = undefined;
  return worker || createMainWorker();
}
