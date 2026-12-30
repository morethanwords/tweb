import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';

// jsdom has neither a canvas text measurement nor a Range layout for the file name.
vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 10}));

/**
 * wrapDocument, loaded once the browser globals its module graph touches are stubbed. The test file mocks
 * `@components/wrappers/photo` and `@lib/apiManagerProxy` itself: a `vi.mock` is hoisted only in the file it is in.
 */
export async function loadWrapDocument() {
  stubBrowserGlobals();
  return (await import('@components/wrappers/document')).default;
}

export function fileInMessage(doc: {size?: number} & Record<string, any>, overrides: Record<string, any> = {}) {
  return {
    message: {_: 'message', mid: 1, peerId: 1, date: 0, pFlags: {}, media: {_: 'messageMediaDocument', document: doc}} as any,
    middleware: getMiddleware().get(),
    getSize: () => 320,
    cacheContext: {downloaded: doc.size, url: 'blob:test', type: 'full'} as any,
    managers: {apiFileManager: {isDownloading: async() => false}} as any,
    ...overrides
  };
}
