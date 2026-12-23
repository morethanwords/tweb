import deepEqual from '@helpers/object/deepEqual';

export default function compareAndWrite(current: any, value: any, expected: any, write: () => void) {
  if(deepEqual(current, value)) return true;
  if(!deepEqual(current, expected)) return false;
  write();
  return true;
}
