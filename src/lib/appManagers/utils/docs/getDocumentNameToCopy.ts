import type {MyDocument} from '@appManagers/appDocsManager';
import type {DocumentAttribute} from '@layer';
import getAudioAttribute from '@appManagers/utils/docs/getAudioAttribute';

export default function getDocumentNameToCopy(doc: MyDocument) {
  switch(doc?.type) {
    case 'sticker':
    case 'gif':
    case 'video':
    case 'round':
    case 'voice':
      return;
  }

  // * the name it is saved under: a track's or a picture's ends in an extension of its kind (AppDocsManager.saveDoc)
  const fileName = doc?.file_name ||
    (doc?.attributes?.find((attribute) => attribute._ === 'documentAttributeFilename') as DocumentAttribute.documentAttributeFilename)?.file_name;
  if(doc?.type === 'audio') {
    const attribute = getAudioAttribute(doc);
    const title = attribute?.title || (attribute?.performer ? undefined : fileName);
    return [attribute?.performer, title].filter(Boolean).join(' – ') || undefined;
  }

  return fileName || undefined;
}
