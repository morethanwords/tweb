import {insertInSortedSlicedArray} from '@helpers/array/insertInSortedSlicedArray';
import lastItem from '@helpers/array/lastItem';
import compareLong from '@helpers/long/compareLong';
import {SlicedCachedFetcher} from '@appManagers/utils/chats/slicedCachedFetcher';
import type {ChannelAdminLogEvent} from '@layer';

function makeReader(ids: Long[], firstPageSize = ids.length) {
  const cache = new SlicedCachedFetcher<Pick<ChannelAdminLogEvent, 'id'>>();
  return async(limit: number, offsetId?: Long, backLimit = 0) => {
    const {items, isStart, isEnd} = await cache.getItems({
      offsetId,
      limit,
      backLimit,
      getId: event => event.id,
      fetchItems: async({offsetId, limit}) => ids
      .filter(id => !offsetId || BigInt(id) < BigInt(offsetId))
      .slice(0, offsetId ? limit : Math.min(limit, firstPageSize))
      .map(id => ({id}))
    });
    return {ids: items.map(event => event.id), isStart, isEnd};
  };
}

// Desktop continues below the smallest ID after a short nonempty page (history_admin_log_inner.cpp:1212,1323).
test('a short page above 2^53 still connects to older events in both directions', async() => {
  const ids = [
    '9007199254740996', '9007199254740995', '9007199254740994',
    '9007199254740993', '9007199254740992', 9007199254740991, 800
  ];
  const read = makeReader(ids, 3);
  const first = await read(30);
  expect(first.isEnd).toBe(false);
  const older = await read(30, lastItem(first.ids));
  expect([...first.ids, ...older.ids]).toEqual(ids);

  const newer = await read(0, 800, 50);
  expect(newer.ids).toEqual(ids.slice(0, -1));
  expect(newer.isStart).toBe(true);
});

test('reopening after new activity joins the fresh pages to the old log without duplicates', async() => {
  const ids = Array.from({length: 117}, (_, i) => 800 - i * 3);
  const visible = ids.slice(78);
  const read = makeReader(visible);
  const first = await read(30);
  const last = await read(30, lastItem(first.ids));
  expect(last.ids).toEqual(visible.slice(30));

  visible.unshift(...ids.slice(0, 78));
  await read(30);
  const head = await read(18, 0);
  const middle = await read(50, lastItem(head.ids));
  expect(middle.isEnd).toBe(false);
  const tail = await read(50, lastItem(middle.ids));
  expect([...head.ids, ...middle.ids, ...tail.ids]).toEqual(ids);

  const newer = await read(0, ids[88], 50);
  expect(newer.ids).toEqual(ids.slice(38, 88));
  expect(newer.isStart).toBe(false);
  const newest = await read(0, newer.ids[0], 50);
  expect(newest.ids).toEqual(ids.slice(0, 38));
  expect(newest.isStart).toBe(true);
});

test('a page overlapping three ranges unites them without collapsing adjacent long IDs', () => {
  const ids = [
    '10000000000000001', '10000000000000000', '9999999999999999',
    '9007199254740996', '9007199254740994', '9007199254740993',
    '9007199254740992', '9007199254740991', '802'
  ];
  const slices = [ids.slice(0, 2), ids.slice(3, 5), ids.slice(6)];
  insertInSortedSlicedArray(ids.slice(1, 7), slices, (a, b) => compareLong(b, a));
  expect(slices).toEqual([ids]);
});
