import {PageBlock, PageListItem, PageListOrderedItem, RichMessage} from '@layer';

export type ListItem = PageListItem | PageListOrderedItem;
type List = PageBlock.pageBlockList | PageBlock.pageBlockOrderedList;

type UpdateResult<T> = {
  found: boolean,
  value: T
};

function isList(block: PageBlock): block is List {
  return block._ === 'pageBlockList' || block._ === 'pageBlockOrderedList';
}

export function hasItemBlocks(item: ListItem): item is PageListItem.pageListItemBlocks | PageListOrderedItem.pageListOrderedItemBlocks {
  return item._ === 'pageListItemBlocks' || item._ === 'pageListOrderedItemBlocks';
}

function getInnerBlocks(block: PageBlock): {
  blocks: PageBlock[],
  transparent?: true,
  rebuild: (blocks: PageBlock[]) => PageBlock
} | undefined {
  switch(block._) {
    case 'pageBlockDetails':
    case 'pageBlockBlockquoteBlocks':
      return {blocks: block.blocks, rebuild: (blocks) => ({...block, blocks})};
    case 'pageBlockCover':
      return {blocks: [block.cover], transparent: true, rebuild: ([cover]) => ({...block, cover})};
    default:
      return;
  }
}

function updateBlocks(blocks: PageBlock[], path: number[], checked: boolean): UpdateResult<PageBlock[]> {
  const [index, ...remainder] = path;
  if(index === undefined || index < 0 || index >= blocks.length) {
    return {found: false, value: blocks};
  }

  const result = updateBlock(blocks[index], remainder, checked);
  if(!result.found || result.value === blocks[index]) {
    return {found: result.found, value: blocks};
  }

  const value = [...blocks];
  value[index] = result.value;
  return {found: true, value};
}

function updateListItem(item: ListItem, path: number[], checked: boolean): UpdateResult<ListItem> {
  if(!path.length) {
    if(!item.pFlags.checkbox) {
      return {found: false, value: item};
    }

    if(!!item.pFlags.checked === checked) {
      return {found: true, value: item};
    }

    return {
      found: true,
      value: {
        ...item,
        pFlags: {
          ...item.pFlags,
          checked: checked || undefined
        }
      }
    };
  }

  if(!hasItemBlocks(item)) {
    return {found: false, value: item};
  }

  const result = updateBlocks(item.blocks, path, checked);
  if(!result.found || result.value === item.blocks) {
    return {found: result.found, value: item};
  }

  return {
    found: true,
    value: {
      ...item,
      blocks: result.value
    }
  };
}

function updateList(block: List, path: number[], checked: boolean): UpdateResult<List> {
  const [index, ...remainder] = path;
  if(index === undefined || index < 0 || index >= block.items.length) {
    return {found: false, value: block};
  }

  const result = updateListItem(block.items[index], remainder, checked);
  if(!result.found || result.value === block.items[index]) {
    return {found: result.found, value: block};
  }

  const items = [...block.items] as typeof block.items;
  items[index] = result.value as typeof block.items[number];
  return {
    found: true,
    value: {
      ...block,
      items
    } as typeof block
  };
}

function updateBlock(block: PageBlock, path: number[], checked: boolean): UpdateResult<PageBlock> {
  if(isList(block)) {
    return updateList(block, path, checked);
  }

  const inner = getInnerBlocks(block);
  if(!inner) {
    return {found: false, value: block};
  }

  const result = updateBlocks(inner.blocks, inner.transparent ? [0, ...path] : path, checked);
  if(!result.found || result.value === inner.blocks) {
    return {found: result.found, value: block};
  }

  return {found: true, value: inner.rebuild(result.value)};
}

function blocksHaveCheckbox(blocks: PageBlock[]): boolean {
  return blocks.some((block) => {
    if(isList(block)) {
      return (block.items as ListItem[]).some((item) => {
        return !!item.pFlags.checkbox || (hasItemBlocks(item) && blocksHaveCheckbox(item.blocks));
      });
    }

    const inner = getInnerBlocks(block);
    return !!inner && blocksHaveCheckbox(inner.blocks);
  });
}

export function hasRichMessageChecklist(richMessage: RichMessage.richMessage) {
  return blocksHaveCheckbox(richMessage.blocks);
}

/** Applies the checklist path: root block index, then child block/list-item indices; a cover is transparent. `undefined` for a stale/invalid path; an idempotent update returns the original instance */
export default function toggleRichMessageChecklist(
  richMessage: RichMessage.richMessage,
  path: number[],
  checked: boolean
): RichMessage.richMessage | undefined {
  if(!path.length) {
    return;
  }

  const result = updateBlocks(richMessage.blocks, path, checked);
  if(!result.found) {
    return;
  }

  if(result.value === richMessage.blocks) {
    return richMessage;
  }

  return {
    ...richMessage,
    blocks: result.value
  };
}
