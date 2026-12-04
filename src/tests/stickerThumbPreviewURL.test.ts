import type {MyDocument} from '@appManagers/appDocsManager';
import type {PhotoSize} from '@layer';
import {pngBytes} from '@/tests/fixtures/png';
import {webpBytes} from '@/tests/fixtures/webp';

// A static sticker's thumbnail comes as WebP. Where the browser does not show WebP it is converted to PNG first (and
// the document marked so), and the picture made of it says which of the two it is - in Safari too, which shows WebP.

vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@environment/userAgent')>(),
  IS_SAFARI: true
}));

import getPreviewURLFromThumb from '@helpers/getPreviewURLFromThumb';

function sticker(converted: boolean): MyDocument {
  return {
    _: 'document',
    id: '1',
    access_hash: '2',
    file_reference: [],
    date: 0,
    dc_id: 2,
    size: 0,
    mime_type: 'image/webp',
    attributes: [],
    pFlags: converted ? {stickerThumbConverted: true} : {}
  } as MyDocument;
}

const thumb = (bytes: Uint8Array): PhotoSize.photoStrippedSize => ({_: 'photoStrippedSize', type: 'i', bytes});

describe('a sticker\'s thumbnail in Safari', () => {
  it('is a WebP picture as it came', () => {
    expect(getPreviewURLFromThumb(sticker(false), thumb(webpBytes()), true)).toMatch(/^data:image\/webp;base64,/);
  });

  it('is a PNG picture once converted', () => {
    expect(getPreviewURLFromThumb(sticker(true), thumb(Uint8Array.from(pngBytes(1, 1))), true)).toMatch(/^data:image\/png;base64,/);
  });
});
