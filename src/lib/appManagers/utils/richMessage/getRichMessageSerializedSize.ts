import type {PageBlock} from '@layer';
import {TLSerialization} from '@lib/mtproto/tl_utils';

export default function getRichMessageSerializedSize(blocks: PageBlock[]) {
  try {
    const serializer = new TLSerialization();
    serializer.storeObject(blocks, 'Vector<PageBlock>', 'rich_message.blocks');
    return serializer.getOffset();
  } catch{
    return Number.POSITIVE_INFINITY;
  }
}
