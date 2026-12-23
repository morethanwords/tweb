import assumeType from '@helpers/assumeType';
import {Document} from '@layer';
import {logger} from '@lib/logger';
import {QUALITY_FILE_MIME_TYPE} from '@appManagers/constants';

export const ctx = self as any as ServiceWorkerGlobalScope;
export const log = logger('HLS');
export const swLog = logger('SW-HLS');

export function isDocumentHlsQualityFile(doc: Document | undefined) {
  assumeType<Document.document | undefined>(doc);
  return doc?.mime_type === QUALITY_FILE_MIME_TYPE;
}
