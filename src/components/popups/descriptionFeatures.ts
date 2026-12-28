import {i18n, LangPackKey} from '@lib/langPack';

export default function createDescriptionFeatures(langKeys: LangPackKey[]) {
  const features = document.createElement('ul');
  features.classList.add('popup-description-features');
  features.append(...langKeys.map((key) => {
    const li = document.createElement('li');
    li.append(i18n(key));
    return li;
  }));
  return features;
}
