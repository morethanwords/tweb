/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

/**
 * A chat list over a sorted list, both made without their constructors (which build the DOM): a suite hands each the
 * stubs its tests need - how the sorted list builds its rows and what it holds, the list's pages (`dialogsFetcher`).
 * The list keys its rows by peer and is past the app's first page, unless the stubs say otherwise
 * @param create makes the list by its own class instead (its listeners on)
 */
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
