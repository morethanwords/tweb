import {isRecord} from '@helpers/object/isObject';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

/**
 * ignores `undefined` properties
 * `ignoreKeys` applies only at the top level — it is NOT propagated into nested objects
 */
export default function deepEqual<T>(x: T, y: T, ignoreKeys?: (keyof T)[]): boolean {
  const ignoreSet = ignoreKeys && new Set(ignoreKeys);
  const okok = (obj: any) => Object.keys(obj).filter((key) => obj[key] !== undefined);
  const ok = ignoreKeys ? (obj: any) => okok(obj).filter((key) => !ignoreSet.has(key as any)) : okok,
    tx = typeof x,
    ty = typeof y;
  return x && y && tx === 'object' && tx === ty ? (
    ok(x).length === ok(y).length &&
      ok(x).every((key) => deepEqual((x as any)[key], (y as any)[key]))
  ) : (x === y);
}

/**
 * Where `after` differs from `before`, as paths (`joinDeepPath`; '' for the whole when one of them is no object): down
 * through the objects both have, an array or any other value taken whole
 */
export function changedDeepPaths(before: unknown, after: unknown, path: string[] = []): string[] {
  if(!isRecord(before) || !isRecord(after)) {
    return deepEqual(before, after) ? [] : [joinDeepPath(...path)];
  }

  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...keys].flatMap((key) => changedDeepPaths(before[key], after[key], [...path, key]));
}
