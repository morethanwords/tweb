import deferredPromise from '@helpers/cancellablePromise';

import getClientAccount from '@lib/serviceWorker/clientAccounts';
import {get500ErrorResponse} from '@lib/serviceWorker/errors';
import {parseRange, refuseNavigation, setMediaContentType} from '@lib/serviceWorker/stream';

import {fetchAndConcatFileParts} from '@lib/hls/fetchAndConcatFileParts';
import {HlsStreamUrlParams} from '@lib/hls/onHlsQualityFileFetch';
import {swLog} from '@lib/hls/common';
import {splitRangeForGettingFileParts} from '@lib/hls/splitRangeForGettingFileParts';

const ctx = self as any as ServiceWorkerGlobalScope;

export async function onHlsStreamFetch(event: FetchEvent, inParams: string, search: string) {
  // * the URL is the one the app made for a video's segment, but a page can name it too, with any type it likes
  if(refuseNavigation(event)) {
    return;
  }

  const deferred = deferredPromise<Response>();
  event.respondWith(deferred);

  try {
    const {docId, dcId, size, mimeType}: HlsStreamUrlParams = JSON.parse(decodeURIComponent(inParams));
    const range = parseRange(event.request.headers.get('Range'));

    const client = await ctx.clients.get(event.clientId);
    const accountNumber = await getClientAccount(client);


    const [lowerBound, upperBound] = range;
    const {ranges, alignedLowerBound} = splitRangeForGettingFileParts(lowerBound, upperBound);

    const filePart = await fetchAndConcatFileParts({docId, dcId, accountNumber}, ranges);

    const headers: Record<string, string> = {
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${range[0]}-${range[1]}/${size || '*'}`,
      'Content-Length': `${upperBound - lowerBound + 1}`
    };

    setMediaContentType(headers, mimeType);

    const resultingBuffer = filePart.slice(lowerBound - alignedLowerBound, upperBound - alignedLowerBound + 1);

    deferred.resolve(
      new Response(resultingBuffer, {
        status: 206,
        statusText: 'Partial Content',
        headers
      })
    );
  } catch(e) {
    deferred.resolve(get500ErrorResponse());
    swLog.error(e);
  }
}
