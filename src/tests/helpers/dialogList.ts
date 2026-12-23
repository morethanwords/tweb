/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

export default async function setupDialogList({sortedList: sortedListStubs, list: listStubs, create}: {
  sortedList?: Record<string, any>,
  list?: Record<string, any>,
  create?: () => any
} = {}) {
  stubBrowserGlobals();
  const [{default: SortedDialogList}, {AutonomousDialogListBase}] = await Promise.all([
    import('@components/sortedDialogList'),
    import('@components/autonomousDialogList/base')
  ]);

  const sortedList = Object.create(SortedDialogList.prototype);
  Object.assign(sortedList, {unmountedDialogElements: new WeakMap()}, sortedListStubs);

  const list = create ? create() : Object.create(AutonomousDialogListBase.prototype);
  Object.assign(list, {
    sortedList,
    indexKey: 'index_0',
    loadedDialogsAtLeastOnce: true,
    appDialogsManager: {isFirstDialogsLoad: false},
    getDialogKey: (dialog: {peerId: PeerId}) => dialog.peerId
  }, listStubs);

  return {list, sortedList, AutonomousDialogListBase};
}
