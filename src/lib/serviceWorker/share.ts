import {log, serviceMessagePort} from '@lib/serviceWorker/index.service';

const ctx = self as any as ServiceWorkerGlobalScope;

const deferred: {[id: string]: ShareData[]} = {};

function parseFormData(formData: FormData): ShareData {
  return {
    files: formData.getAll('files') as File[],
    title: formData.get('title') as string,
    text: formData.get('text') as string,
    url: formData.get('url') as string
  };
}

async function processShareEvent(formData: FormData, clientId: string) {
  try {
    log('share data', formData);
    const data = parseFormData(formData);
    (deferred[clientId] ??= []).push(data);
  } catch(err) {
    log.warn('something wrong with the data', err);
  }
};

export function checkWindowClientForDeferredShare(windowClient: WindowClient) {
  const arr = deferred[windowClient.id];
  if(!arr) {
    return;
  }

  delete deferred[windowClient.id];

  log('releasing share events to client:', windowClient.id, 'length:', arr.length);
  arr.forEach((data) => {
    serviceMessagePort.invokeVoid('share', data, windowClient);
  });
}

export default function onShareFetch(event: FetchEvent, params: string) {
  const promise = event.request.formData()
  .then((formData) => {
    processShareEvent(formData, event.resultingClientId)
    // not a relative address: it would be read from the worker's own one, and `..` led out of the app's folder
    return Response.redirect(ctx.registration.scope);
  });

  event.respondWith(promise);
}
