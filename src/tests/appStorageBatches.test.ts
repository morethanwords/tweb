import {beforeAll, expect, test} from 'vitest';
import {getDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';

beforeAll(() => DeferredIsUsingPasscode.resolveDeferred(false));

test('the last edit in a batch wins independently for each key', async() => {
  const db = getDatabaseState(1);
  const storage = new AppStorage(db, 'session');
  await new IDBStorage(db, 'session').save(['gone', 'back'], [1, 2]);
  await Promise.all([
    storage.set({gone: 3, changed: 'old'}),
    storage.delete('gone'),
    storage.delete('back'),
    storage.set({back: false, changed: 'new'}),
    storage.whenSaved(true)
  ]);

  const cold = new AppStorage(db, 'session');
  expect(await cold.getAllEntries()).toEqual([['back', false], ['changed', 'new']]);
  expect(await Promise.all(['changed', 'back', 'gone'].map((key) => cold.get(key))))
  .toEqual(['new', false, undefined]);
});

test('a numeric user id cancels a queued write under the same object key', async() => {
  const db = getDatabaseState(2);
  const users = new AppStorage<Record<number, string>, typeof db>(db, 'users');
  await Promise.all([users.delete(3), users.set({4: 'keep', 5: 'cancel'}), users.delete(5)]);
  await users.whenSaved(true);
  expect(await new IDBStorage(db, 'users').getAllEntries()).toEqual([['4', 'keep']]);
});

test('sticker previews stay in memory while only installed sets persist', async() => {
  const db = getDatabaseState(3);
  const sets = new AppStorage(db, 'stickerSets');
  await sets.set({installed: {id: 1}, other: {id: 2}});
  await sets.whenSaved(true);
  await Promise.all([sets.delete('installed', true), sets.set({preview: {id: 3}}, true)]);
  await sets.whenSaved(true);

  expect(await sets.get('installed')).toEqual({id: 1});
  expect(await sets.get('preview')).toEqual({id: 3});
  expect(await new IDBStorage(db, 'stickerSets').getAllEntries()).toEqual([['other', {id: 2}]]);
});

test('clearing users leaves the same key in chats and in another account', async() => {
  const first = getDatabaseState(1);
  const second = getDatabaseState(3);
  const users = new AppStorage(first, 'users');
  const chats = new AppStorage(first, 'chats');
  const other = new AppStorage(second, 'users');
  await Promise.all([users.set({42: 'A'}), chats.set({42: 'group'}), other.set({42: 'B'})]);
  await Promise.all([users, chats, other].map((storage) => storage.whenSaved(true)));
  await users.clear();

  expect(await Promise.all([
    new IDBStorage(first, 'users').get('42'),
    new IDBStorage(first, 'chats').get('42'),
    new IDBStorage(second, 'users').get('42')
  ])).toEqual([undefined, 'group', 'B']);
});

test('a failed batch rolls back both edits and the next batch can commit', async() => {
  const db = {
    name: 'unique-names',
    version: 1,
    stores: [{name: 'users', indexes: [{indexName: 'name', keyPath: 'name', objectParameters: {unique: true}}]}]
  };
  const disk = new IDBStorage(db, 'users');
  await disk.save('1', {name: 'Ada'});
  const users = new AppStorage(db, 'users');

  await Promise.all([users.set({1: {name: 'Bo'}}), users.set({2: {name: 'Bo'}})]);
  await expect(users.whenSaved(true)).rejects.toMatchObject({name: 'ConstraintError'});
  expect(await disk.getAllEntries()).toEqual([['1', {name: 'Ada'}]]);

  await users.set({2: {name: 'Bo'}});
  await users.whenSaved(true);
  expect(await disk.get('2')).toEqual({name: 'Bo'});
});

test('overlapping read-modify-writes return the previous value, including an update that declines to write', async() => {
  const db = getDatabaseState(4);
  const left = new IDBStorage(db, 'session');
  const right = new IDBStorage(db, 'session');
  await left.save('settings', {sound: true, zoom: 1});
  type Settings = {sound: boolean, zoom: number};

  const previous = await Promise.all([
    left.update<Settings>('settings', (value) => ({...value, sound: false})),
    right.update<Settings>('settings', () => undefined),
    right.update<Settings>('settings', (value) => ({...value, zoom: value.zoom + 1}))
  ]);
  expect(previous).toEqual([{sound: true, zoom: 1}, {sound: false, zoom: 1}, {sound: false, zoom: 1}]);
  expect(await left.get('settings')).toEqual({sound: false, zoom: 2});
});
