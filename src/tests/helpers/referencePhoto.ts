import type {Photo} from '@layer';

// * a photo whose file reference is `reference`: what an expired reference is renewed for
export default function referencePhoto(id: string, reference: number[]): Photo.photo {
  return {
    _: 'photo', pFlags: {}, id, access_hash: '1', file_reference: reference, date: 0, dc_id: 2,
    sizes: [{_: 'photoSize', type: 'x', w: 800, h: 600, size: 1000}]
  };
}
