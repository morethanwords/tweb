import {GroupMediaLayout, Layouter, RectPart} from '@components/groupedLayout';
import {MESSAGES_ALBUM_MAX_SIZE} from '@appManagers/constants';
import chunk from '@helpers/array/chunk';

export const ALBUM_ITEM_SPACING = 1;

export type AlbumOptions = {
  items: {w: number, h: number}[],
  maxWidth: number,
  minWidth: number,
  spacing: number,
  maxHeight?: number
};

export function resetAlbumItemCorners(div: HTMLElement) {
  div.style.borderStartStartRadius = div.style.borderEndStartRadius = div.style.borderStartEndRadius = div.style.borderEndEndRadius = '';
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

  const items = layout.map(({geometry, sides}, idx) => {
    let div: HTMLElement;
    div = children[idx] as HTMLElement;
    if(!div) {
      div = document.createElement('div');
      container.append(div);
    }

    div.classList.add('album-item');
    if(!options.noGroupedItem) div.classList.add('grouped-item');

    div.style.width = (geometry.width / width * 100) + '%';
    div.style.height = (geometry.height / height * 100) + '%';
    div.style.top = (geometry.y / height * 100) + '%';
    div.style.insetInlineStart = (geometry.x / width * 100) + '%';

    resetAlbumItemCorners(div);

    if(sides & RectPart.Left && sides & RectPart.Top) {
      div.style.borderStartStartRadius = `calc(var(--border-start-start-radius) - ${options.spacing}px)`;
    }

    if(sides & RectPart.Left && sides & RectPart.Bottom) {
      div.style.borderEndStartRadius =  `calc(var(--border-end-start-radius) - ${options.spacing}px)`;
    }

    if(sides & RectPart.Right && sides & RectPart.Top) {
      div.style.borderStartEndRadius =  `calc(var(--border-start-end-radius) - ${options.spacing}px)`;
    }

    if(sides & RectPart.Right && sides & RectPart.Bottom) {
      div.style.borderEndEndRadius =  `calc(var(--border-end-end-radius) - ${options.spacing}px)`;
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
