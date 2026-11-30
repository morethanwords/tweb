/*
 * Every core member a plugin (or the SDK) patches, calls or reads must still
 * exist upstream. Failing here after a merge means upstream renamed or
 * removed something — update the plugin, not core.
 */

import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {checkContract, PatchContract, SDK_CONTRACTS} from '@/plugins/sdk/contracts';
import {AI_TRANSLATE_CONTRACTS} from '@/plugins/aiTranslate/contracts';

const ALL: [string, PatchContract[]][] = [
  ['sdk', SDK_CONTRACTS],
  ['aiTranslate', AI_TRANSLATE_CONTRACTS]
];

describe('core contracts', () => {
  test.each(ALL.flatMap(([owner, contracts]) => contracts.map((c) => [owner, c.file, c] as const)))(
    '%s → %s',
    (_owner, file, contract) => {
      const source = readFileSync(join(process.cwd(), file), 'utf8');
      expect(checkContract(contract, source)).toEqual([]);
    }
  );
});

describe('checkContract', () => {
  const source = `
export default class Foo {
  public bar: number;
  private baz?: string;
  constructor(public chat: Chat, private managers: AppManagers) {}
  public async doIt(x: number) {}
  private helper<T>(y: T) {}
  onEvent = (e) => {};
  callback: (a: number) => void;
  public get field() {return this.baz;}
}`;

  test('finds methods, fields and constructor parameter properties', () => {
    expect(checkContract({
      file: 'x',
      className: 'Foo',
      methods: ['doIt', 'helper', 'onEvent'],
      fields: ['bar', 'baz', 'callback', 'field', 'chat', 'managers']
    }, source)).toEqual([]);
  });

  test('reports what is missing', () => {
    expect(checkContract({
      file: 'x',
      className: 'Bar',
      methods: ['gone'],
      fields: ['nope']
    }, source)).toEqual([
      'x (Bar): class not found',
      'x (Bar): method "gone" not found',
      'x (Bar): field "nope" not found'
    ]);
  });

  test('a call site or a plain parameter is not mistaken for a declaration', () => {
    expect(checkContract({file: 'x', className: 'Foo', methods: ['other'], fields: ['x', 'y']}, source + '\nthis.other();')).toEqual([
      'x (Foo): method "other" not found',
      'x (Foo): field "x" not found',
      'x (Foo): field "y" not found'
    ]);
  });
});
