import '@helpers/peerIdPolyfill';
import {OwnedStoreKeys, UnsettledWrites} from '@appManagers/utils/messages/ownedStore';

const ME = 1 as PeerId;
const NEXT = 2 as PeerId;

describe('a store that is its user\'s', () => {
  test('its keys are read once per user, without the store\'s own ones; again for another user or once forgotten', async() => {
    const getAllKeys = vi.fn(async(): Promise<IDBValidKey[]> => ['owner', '1_2', '1_3']);
    const keys = new OwnedStoreKeys(getAllKeys, ['owner']);
    expect([...await keys.get(ME)]).toEqual(['1_2', '1_3']);
    await keys.get(ME);
    expect(getAllKeys).toHaveBeenCalledTimes(1);
    await keys.get(NEXT);
    expect(getAllKeys).toHaveBeenCalledTimes(2);
    keys.forget();
    await keys.get(NEXT);
    expect(getAllKeys).toHaveBeenCalledTimes(3);
  });

  test('a read that fails is no keys where asked so, a rejection otherwise', async() => {
    const failing = async(): Promise<IDBValidKey[]> => {
      throw new Error('denied');
    };
    expect([...await new OwnedStoreKeys(failing, [], true).get(ME)]).toEqual([]);
    await expect(new OwnedStoreKeys(failing, []).get(ME)).rejects.toThrow();
  });

  test('what waits for the store runs in order for its own user only; "Clear cache" stands for all before it and is never trimmed', async() => {
    const done: string[] = [];
    const op = (name: string) => async(): Promise<void> => {
      done.push(name);
    };
    const writes = new UnsettledWrites(2);
    writes.add(op('a'), ME);
    writes.add(op('clear'), ME, 'all');
    writes.add(op('b'), NEXT);
    writes.add(op('c'), ME);
    expect(writes.length).toBe(3);
    writes.trim();
    expect(writes.length).toBe(2);
    writes.add(op('d'), ME);
    writes.dropLast();
    await writes.run(ME);
    expect(done).toEqual(['clear', 'c']);
    expect(writes.length).toBe(0);
  });
});

describe('a write of a store that is its user\'s', () => {
  const setup = (settled: boolean) => {
    const writes = new UnsettledWrites(100);
    const done: string[] = [];
    const op = (name: string) => async(): Promise<void> => {
      done.push(name);
    };
    const write = (name: string, takes?: 'deletion' | 'all', currentUser = ME) => writes.write({
      userId: ME,
      currentUser,
      operation: op(name),
      takes,
      settle: async() => settled,
      drain: (userId) => writes.run(userId)
    });
    return {writes, done, write};
  };

  test('settled: what waited goes first, then the write', async() => {
    const {writes, done, write} = setup(true);
    writes.add(async() => void done.push('waited'), ME);
    await write('added');
    expect(done).toEqual(['waited', 'added']);
    expect(writes.length).toBe(0);
  });

  test('a deletion that fails stays for the next time, with the deletions after it; an addition that fails, or waited behind it, goes', async() => {
    const writes = new UnsettledWrites(100);
    const done: string[] = [];
    let fails = true;
    const op = (name: string, failing?: boolean) => async(): Promise<void> => {
      if(failing && fails) throw new Error('not readable now');
      done.push(name);
    };
    const write = (operation: () => Promise<void>, takes?: 'deletion' | 'all') => writes.write({
      userId: ME,
      currentUser: ME,
      operation,
      takes,
      settle: async() => true,
      drain: (userId) => writes.run(userId)
    });

    await write(op('added', true));
    expect(writes.length).toBe(0);
    await write(op('deleted', true), 'deletion');
    expect(writes.length).toBe(1);
    writes.add(op('added behind'), ME, 'addition');
    writes.add(op('deleted behind'), ME);
    await write(op('added after', true));
    expect(writes.length).toBe(2);
    expect(done).toEqual([]);

    fails = false;
    await write(op('added at last'));
    expect(done).toEqual(['deleted', 'deleted behind', 'added at last']);
    expect(writes.length).toBe(0);
  });

  test('not settled: an addition is dropped, a deletion waits; for another user by now, nothing', async() => {
    const {writes, done, write} = setup(false);
    await write('added');
    expect(writes.length).toBe(0);
    await write('deleted', 'deletion');
    expect(writes.length).toBe(1);
    await write('other', 'deletion', NEXT);
    expect(writes.length).toBe(1);
    expect(done).toEqual([]);
  });
});
