import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';

/**
 * wrapDocument, loaded once the browser globals its module graph touches are stubbed. The test file mocks
 * `@components/wrappers/photo` and `@lib/apiManagerProxy` itself: a `vi.mock` is hoisted only in the file it is in.
 */
export async function loadWrapDocument() {
  stubBrowserGlobals();
  return (await import('@components/wrappers/document')).default;
}

/**
 * What wrapDocument is given to draw `doc` as the file of a message: already in the cache and downloading nowhere,
 * unless `overrides` say otherwise.
 */
export function fileInMessage(doc: {size?: number} & Record<string, any>, overrides: Record<string, any> = {}) {
  return {
    message: {_: 'message', mid: 1, peerId: 1, date: 0, pFlags: {}, media: {_: 'messageMediaDocument', document: doc}} as any,
    middleware: getMiddleware().get(),
    cacheContext: {downloaded: doc.size, url: 'blob:test', type: 'full'} as any,
    managers: {apiFileManager: {isDownloading: async() => false}} as any,
    ...overrides
  };
}
