import deepEqual from '@helpers/object/deepEqual';

/**
 * A key's compare-and-write as a tab of the site does it (`LocalStorage.setIfEqual`), for the storages' fakes: `write`
 * only while the key holds `expected` (`current`); whether it holds `value` by then
 */
export default function compareAndWrite(current: any, value: any, expected: any, write: () => void) {
  if(deepEqual(current, value)) return true;
  if(!deepEqual(current, expected)) return false;
  write();
  return true;
}
