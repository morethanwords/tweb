import {DocumentAttribute} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';

export default function getAudioAttribute(doc: MyDocument) {
  return doc?.attributes?.find(
    (attribute) => attribute._ === 'documentAttributeAudio'
  ) as DocumentAttribute.documentAttributeAudio;
}
