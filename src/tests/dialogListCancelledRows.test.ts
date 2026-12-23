import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import setupDialogList from '@/tests/helpers/dialogList';

async function setup(list?: Record<string, any>) {
  const elements: {destroy: ReturnType<typeof vi.fn>}[] = [];
  const context = await setupDialogList({
    sortedList: {
      getDialogElement: (): undefined => undefined,
      createItemForKey: async(key: PeerId) => {
        const element = {destroy: vi.fn()};
        elements.push(element);
        return {id: key, index: key, value: {type: 'dialog', value: element}};
      }
    },
    list
  });

  return {...context, elements};
}

const peerIds = [1, 2, 3].map((userId) => (userId as UserId).toPeerId(false));

describe('chat lists: rows built for a load that was called off', () => {
  test('a page called off destroys the rows built for it', async() => {
    const {list, elements} = await setup({
      dialogsFetcher: async() => ({dialogs: peerIds.map((peerId) => ({peerId, index_0: peerId})), count: 3, isEnd: true})
    });

    await expect(list.loadDialogsInner({offsetIndex: 0, canFinish: () => !elements.length})).rejects.toThrow();

    expect(elements).toHaveLength(peerIds.length);
    elements.forEach((element) => expect(element.destroy).toHaveBeenCalledTimes(1));
  }, 60e3);

  test('a first page called off before it comes asks for nothing more and builds nothing', async() => {
    vi.useFakeTimers();
    try {
      const dialogsFetcher = vi.fn(async() => ({dialogs: [] as any[], count: 0, isEnd: false}));
      const {list, elements} = await setup({
        loadedDialogsAtLeastOnce: false,
        appDialogsManager: {isFirstDialogsLoad: true},
        dialogsFetcher
      });

      await expect(list.loadDialogsInner({offsetIndex: 0, canFinish: () => false})).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(1000);

      expect(dialogsFetcher, 'no second read, no refetch').toHaveBeenCalledTimes(1);
      expect(elements).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  }, 60e3);

  test('a row called off destroys the row built for it', async() => {
    const {sortedList, elements} = await setup();

    await sortedList.add(peerIds[0], () => false);

    expect(elements).toHaveLength(1);
    expect(elements[0].destroy).toHaveBeenCalledTimes(1);
  }, 60e3);
});
