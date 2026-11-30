/*
 * Plugin SDK — method patches.
 *
 * Wraps an existing method (usually on a core class prototype) without
 * touching the core file. Use it where a method boundary already sits where a
 * plugin needs to act; use a filter/slot in `hooks.ts` where the logic is in
 * the middle of a method body.
 *
 * Patches are checked twice against upstream drift:
 *   - at runtime, `patchMethod` throws when the target is not a function;
 *   - in tests, every plugin lists its targets in a `contracts.ts`, and
 *     `src/plugins/tests/contracts.test.ts` checks they still exist in source.
 */

import {logger} from '@lib/logger';

const log = logger('PLUGINS');

type AnyFn = (...args: any[]) => any;

export type MethodPatch<Self = any, Args extends any[] = any[], Result = any> = {
  /** Runs before the original. Return an array to replace the arguments. */
  before?: (self: Self, args: Args) => Args | void,
  /** Runs after the original. Return a value (not undefined) to replace the result. */
  after?: (self: Self, result: Result, args: Args) => Result | void,
  /**
   * Takes over the call: `original` is already bound to `self`. Unlike
   * before/after, a throw here is not isolated — it propagates to the caller.
   */
  around?: (original: (...args: Args) => Result, self: Self, args: Args) => Result
};

export class PatchTargetError extends Error {
  constructor(public label: string) {
    super(`patch target ${label} is not a function — upstream probably renamed or removed it`);
    this.name = 'PatchTargetError';
  }
}

const ORIGINAL = Symbol('plugin-original');

/** The unpatched implementation, following any chain of patches. */
export function getOriginal<F extends AnyFn>(fn: F): F {
  let current: any = fn;
  while(current?.[ORIGINAL]) current = current[ORIGINAL];
  return current;
}

/**
 * `key` is a string rather than `keyof T` so private methods of core classes
 * can be patched; the contract test is what keeps the name honest.
 */
export function patchMethod<Self = any, Args extends any[] = any[], Result = any>(
  target: object,
  key: string,
  patch: MethodPatch<Self, Args, Result>,
  options: {owner?: string, label?: string} = {}
): () => void {
  const label = options.label ?? key;
  const owner = options.owner ?? 'anonymous';
  const original: AnyFn = (target as any)[key];
  if(typeof(original) !== 'function') {
    throw new PatchTargetError(label);
  }

  let active = true;
  const isolated = <R>(phase: string, fn: () => R): R | void => {
    try {
      return fn();
    } catch(err) {
      log.error(`${phase} patch of ${label} from "${owner}" threw`, err);
    }
  };

  const wrapped = function(this: Self, ...args: Args): Result {
    if(!active) return original.apply(this, args);

    if(patch.before) {
      const replaced = isolated('before', () => patch.before(this, args));
      if(Array.isArray(replaced)) args = replaced as Args;
    }

    let result: Result = patch.around ?
      patch.around((...a: Args) => original.apply(this, a), this, args) :
      original.apply(this, args);

    if(patch.after) {
      const replaced = isolated('after', () => patch.after(this, result, args));
      if(replaced !== undefined) result = replaced as Result;
    }

    return result;
  };

  (wrapped as any)[ORIGINAL] = original;
  (target as any)[key] = wrapped;

  return () => {
    active = false;
    // Only restore when nobody patched on top of us; otherwise the inactive
    // wrapper just forwards to the original.
    if((target as any)[key] === wrapped) {
      (target as any)[key] = original;
    }
  };
}
