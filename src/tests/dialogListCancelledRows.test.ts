import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// A chat list builds its rows before it puts them in: a page of them, or one row. When that load is called off on the
// way - the list was cleared (a forum's drawer closed, another folder), or it shrank as it was scrolled back - the rows
// built for it are let go of the way a row the list discards is: each one's DialogElement is destroyed, or it keeps what
// it rendered (its emoji status, their players, custom emoji) for good.

async function setup() {
  stubBrowserGlobals();
  const [{default: SortedDialogList}, {AutonomousDialogListBase}] = await Promise.all([
    import('@components/sortedDialogList'),
    import('@components/autonomousDialogList/base')
  ]);

  const elements: {destroy: ReturnType<typeof vi.fn>}[] = [];
  const sortedList = Object.create(SortedDialogList.prototype);
  Object.assign(sortedList, {
    unmountedDialogElements: new WeakMap(),
    createItemForKey: async(key: PeerId) => {
      const element = {destroy: vi.fn()};
      elements.push(element);
      return {id: key, index: key, value: {type: 'dialog', value: element}};
    }
  });

  return {sortedList, elements, AutonomousDialogListBase};
}

const peerIds = [1, 2, 3].map((userId) => (userId as UserId).toPeerId(false));

describe('chat lists: rows built for a load that was called off', () => {
  test('a page called off destroys the rows built for it', async() => {
    const {sortedList, elements, AutonomousDialogListBase} = await setup();
    const list = Object.create(AutonomousDialogListBase.prototype);
    Object.assign(list, {
      sortedList,
      indexKey: 'index_0',
      loadedDialogsAtLeastOnce: true,
      appDialogsManager: {isFirstDialogsLoad: false},
      getDialogKey: (dialog: {peerId: PeerId}) => dialog.peerId,
      dialogsFetcher: async() => ({dialogs: peerIds.map((peerId) => ({peerId, index_0: peerId})), count: 3, isEnd: true})
    });

    await expect(list.loadDialogsInner({offsetIndex: 0, canFinish: () => false})).rejects.toThrow();

    expect(elements).toHaveLength(peerIds.length);
    elements.forEach((element) => expect(element.destroy).toHaveBeenCalledTimes(1));
  }, 60e3);

  test('a row called off destroys the row built for it', async() => {
    const {sortedList, elements} = await setup();

    await sortedList.add(peerIds[0], () => false);

    expect(elements).toHaveLength(1);
    expect(elements[0].destroy).toHaveBeenCalledTimes(1);
  }, 60e3);
});
