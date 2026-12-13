import {GroupMediaLayout, Layouter, RectPart} from '@components/groupedLayout';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';
import chunk from '@helpers/array/chunk';
import type {Document, Photo} from '@layer';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';

export const ALBUM_ITEM_SPACING = 1;
// the width a message's album lays its cells out against, which holds them to their least sizes
export const ALBUM_MIN_WIDTH = 100;

export type AlbumOptions = {
  items: {w: number, h: number}[],
  maxWidth: number,
  minWidth: number,
  spacing: number,
  maxHeight?: number
};

/** The size an album lays a part out by: a photo's size a chat draws it in, a video's own */
export function getAlbumMediaSize(media: Photo.photo | Document.document): AlbumOptions['items'][number] {
  return media._ === 'photo' ? choosePhotoSize(media, 480, 480) as AlbumOptions['items'][number] : {w: media.w, h: media.h};
}

export function resetAlbumItemCorners(div: HTMLElement) {
  div.style.borderStartStartRadius = div.style.borderEndStartRadius = div.style.borderStartEndRadius = div.style.borderEndEndRadius = '';
}

/**
 * Where an album's cell stands in the album's box, in shares of it — its left being the line's start, as an album reads
 * from the right in RTL — and the corners it rounds as one of the album's outer ones (none it does not): CSS properties
 * by their names, for `style.setProperty` or a component's `style`.
 */
export function getAlbumItemPlace({geometry, sides}: GroupMediaLayout, width: number, height: number, spacing: number) {
  const corner = (corner: string, has: number) => has ? `calc(var(--border-${corner}-radius) - ${spacing}px)` : '';
  return {
    'width': (geometry.width / width * 100) + '%',
    'height': (geometry.height / height * 100) + '%',
    'top': (geometry.y / height * 100) + '%',
    'inset-inline-start': (geometry.x / width * 100) + '%',
    'border-start-start-radius': corner('start-start', sides & RectPart.Left && sides & RectPart.Top),
    'border-end-start-radius': corner('end-start', sides & RectPart.Left && sides & RectPart.Bottom),
    'border-start-end-radius': corner('start-end', sides & RectPart.Right && sides & RectPart.Top),
    'border-end-end-radius': corner('end-end', sides & RectPart.Right && sides & RectPart.Bottom)
  };
}

export function layoutAlbum({items, maxWidth, minWidth, spacing, maxHeight}: AlbumOptions) {
  const layout = new Layouter(items, maxWidth, minWidth, spacing, maxHeight).layout();

  const widthItem = layout.find((item) => item.sides & RectPart.Right);
  const width = widthItem.geometry.width + widthItem.geometry.x;

  const heightItem = layout.find((item) => item.sides & RectPart.Bottom);
  const height = heightItem.geometry.height + heightItem.geometry.y;

  return {layout, width, height, stacked: false};
}

// layoutAlbum has no layout for more than one Telegram album. Split larger collages before calling it.
function layoutAlbumItems(options: AlbumOptions) {
  if(options.items.length <= MESSAGES_ALBUM_MAX_SIZE) {
    return layoutAlbum(options);
  }

  const parts = chunk(options.items, MESSAGES_ALBUM_MAX_SIZE).map((items) => layoutAlbum({...options, items}));
  const layout: GroupMediaLayout[] = [];
  let top = 0;
  parts.forEach((part, index) => {
    for(const {geometry, sides} of part.layout) {
      layout.push({
        geometry: {...geometry, y: geometry.y + top},
        sides: sides & ~(index ? RectPart.Top : 0) & ~(index < parts.length - 1 ? RectPart.Bottom : 0)
      });
    }

    top += part.height + options.spacing;
  });

  return {
    layout,
    width: Math.max(...parts.map((part) => part.width)),
    height: top - options.spacing,
    stacked: true
  };
}

export default function prepareAlbum(options: AlbumOptions & {
  container: HTMLElement,
  forMedia?: true,
  noGroupedItem?: boolean
}) {
  const {layout, width, height, stacked} = layoutAlbumItems(options);

  const container = options.container;
  container.style.width = width + 'px';
  container.style.height = height + 'px';
  const children = container.children;

  const items = layout.map((item, idx) => {
    let div: HTMLElement;
    div = children[idx] as HTMLElement;
    if(!div) {
      div = document.createElement('div');
      container.append(div);
    }

    div.classList.add('album-item');
    if(!options.noGroupedItem) div.classList.add('grouped-item');

    // * a cell reused by a new layout (reorder, resize) drops the corners it had as an outer one: none is ''
    const place = getAlbumItemPlace(item, width, height, options.spacing);
    for(const property in place) {
      div.style.setProperty(property, place[property as keyof typeof place]);
    }

    if(options.forMedia) {
      const mediaDiv = document.createElement('div');
      mediaDiv.classList.add('album-item-media');

      div.append(mediaDiv);
    }

    // @ts-ignore

    return div;
  });

  return {items, width, height, stacked};
}
