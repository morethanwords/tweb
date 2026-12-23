import type {DialogFilter} from '@layer';

export default function getDialogIndexKey(localId: DialogFilter.dialogFilter['localId'] = 0) {
  return `index_${localId}` as const;
}
