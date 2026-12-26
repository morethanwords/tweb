// @vitest-environment ./src/tests/domEnv.ts
import I18n, {i18n} from '@lib/langPack';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

const KEY = 'PercentTest' as any;

describe('a percent sign before the number, as Turkish writes it', () => {
  const read = async(text: string, args: any[], rtl?: boolean) => {
    await applyCachedLangPack('tr', {[KEY]: text}, {rtl});
    const element = i18n(KEY, args);
    const plain = I18n.format(KEY, true, args);
    expect(element.textContent).toBe(plain);
    return plain;
  };

  test.each([false, true])('is not taken for a slot (right to left: %s)', async(rtl) => {
    expect(await read('%100 gizli', [], rtl)).toBe('%100 gizli');
    expect(await read('%s ile arama %100 güvenli', ['Ayşe'], rtl)).toBe('Ayşe ile arama %100 güvenli');
    expect(await read('%100 güvenli: %s, %d', ['Ayşe', 3], rtl)).toBe('%100 güvenli: Ayşe, 3');
    expect(await read('%2$s: %1$d, %50', [3, 'Ayşe'], rtl)).toBe('Ayşe: 3, %50');
    expect(await read('%d% indirim', [20], rtl)).toBe('20% indirim');
  });
});
