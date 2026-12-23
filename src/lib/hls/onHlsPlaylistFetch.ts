import deferredPromise from '@helpers/cancellablePromise';
import {InputFileLocation} from '@layer';

import getClientAccount from '@lib/serviceWorker/clientAccounts';
import type {DownloadOptions} from '@appManagers/apiFileManager';
import {get500ErrorResponse} from '@lib/serviceWorker/errors';
import {getMtprotoMessagePort, serviceMessagePort} from '@lib/serviceWorker/index.service';

import {ctx, swLog} from '@lib/hls/common';
import {createHlsVideoSource} from '@lib/hls/createHlsVideoSource';

export async function onHlsPlaylistFetch(event: FetchEvent, params: string, search: string) {
  const deferred = deferredPromise<Response>();
  event.respondWith(deferred);

  try {
    const options: DownloadOptions = JSON.parse(decodeURIComponent(params));

    const client = await ctx.clients.get(event.clientId);
    const accountNumber = await getClientAccount(client);

    const docId = (options.location as InputFileLocation.inputDocumentFileLocation)?.id;

    const altDocs = await serviceMessagePort.invoke('requestAltDocsByDoc', {docId, accountNumber}, undefined, getMtprotoMessagePort());

    if(!altDocs) throw new Error('No alt docs found for document');

    const videoSource = createHlsVideoSource(altDocs);
    if(!videoSource) throw new Error('Failed to create video source for hls streaming');

    deferred.resolve(new Response(videoSource));
  } catch(e) {
    deferred.resolve(get500ErrorResponse());
    swLog.error(e);
  }
}
