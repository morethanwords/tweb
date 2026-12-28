import {FontFamilyName, FontWeightBold} from '@config/font';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {TGICO_CLASS} from '@helpers/tgico';

const texts = ['b', 'б'];
type FontType = 'text' | 'icons' | 'monospace';

type FontsCache = {
  [key: string]: {
    [text: string]: Promise<any>
  }
};

// * per window: a Document PiP one loads its fonts by itself
const caches = new WeakMap<Document, FontsCache>();

const fonts: {[type in FontType]: string} = {
  text: FontFamilyName,
  icons: TGICO_CLASS,
  monospace: 'Roboto Mono'
};

export default function loadFonts(types: {[type in FontType]?: string[] | 'all'} = {
  text: texts,
  icons: undefined,
  monospace: texts
}, doc: Document = document): Promise<any> {
  if(!('fonts' in doc)) {
    return Promise.resolve();
  }

  let cache = caches.get(doc);
  if(!cache) caches.set(doc, cache = {});

  const promises: Promise<any>[] = [];
  for(const type in types) {
    let _texts = types[type as FontType];
    if(_texts === 'all') {
      _texts = texts;
    }

    const font = fonts[type as FontType];
    const weights = type === 'icons' ? [500] : [400, 500, FontWeightBold];
    for(const weight of weights) {
      const _promises = (_texts || [undefined]).map((text) => {
        const key = [weight, '1rem', font].join(' ');
        const promise = (cache[key] ??= {})[text || ''] ??= doc.fonts.load(key, text);
        return promise;
      });
      promises.push(..._promises);
    }
  }

  return Promise.race([
    Promise.all(promises).catch(noop),
    pause(1000)
  ]);
}
