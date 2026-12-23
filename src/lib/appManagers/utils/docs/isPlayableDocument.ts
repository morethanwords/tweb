import type {MyDocument} from '@appManagers/appDocsManager';

export default function isPlayableDocument(doc: Pick<MyDocument, 'type'>) {
  return doc?.type === 'audio' || doc?.type === 'voice' || doc?.type === 'round';
}
