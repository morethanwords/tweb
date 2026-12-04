import {changedDeepPaths} from '@helpers/object/deepEqual';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

describe('changedDeepPaths', () => {
  test('nothing for equal values', () => {
    expect(changedDeepPaths({a: {b: 1, c: [1, 2]}}, {a: {b: 1, c: [1, 2]}})).toEqual([]);
  });

  test('each changed, added or removed value by its path, down through the objects both have', () => {
    const paths = changedDeepPaths(
      {a: {b: 1, c: 2}, d: 1, gone: 1},
      {a: {b: 1, c: 3}, d: 1, added: {x: 1}}
    );
    expect(paths.sort()).toEqual([joinDeepPath('a', 'c'), 'added', 'gone'].sort());
  });

  test('an array changed as a whole', () => {
    expect(changedDeepPaths({list: [1, 2]}, {list: [1, 3]})).toEqual(['list']);
  });

  test('an object that takes the place of another value as a whole', () => {
    expect(changedDeepPaths({a: 1}, {a: {b: 1}})).toEqual(['a']);
  });

  test('the whole for a side that is no object', () => {
    expect(changedDeepPaths(undefined, {a: 1})).toEqual(['']);
    expect(changedDeepPaths({a: 1}, undefined)).toEqual(['']);
  });
});
