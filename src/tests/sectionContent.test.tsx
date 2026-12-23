import {describe, expect, test} from 'vitest';
import {createMemo, createRoot} from 'solid-js';
import Section, {appendSectionContent} from '@components/section';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';

describe('a section handed to imperative code', () => {
  test('appends its content element and returns it', () => {
    const section = (<Section name={'InviteLinks'} noDelimiter />) as HTMLElement;
    const content = appendSectionContent(section);

    expect(content.classList.contains('sidebar-left-section-content')).toBe(true);
    expect(content.parentElement).toBe(section.querySelector('.sidebar-left-section'));
  });

  // Vitest skips Solid's hot-reload transform, so createMemo stands in for the value the dev server returns.
  test('says what is wrong when it is handed the component result instead of the node', () => {
    createRoot((dispose) => {
      const asDevServerWrapsIt = createMemo(() => (<Section name={'InviteLinks'} noDelimiter />));

      expect(() => appendSectionContent(asDevServerWrapsIt as any))
      .toThrow(/expected the section element, got function/);
      expect(() => appendSectionContent(asDevServerWrapsIt as any))
      .toThrow(/unwrapSolidElement/);

      dispose();
    });
  });

  test('unwrapping that same value gives back the node imperative code needs', () => {
    createRoot((dispose) => {
      const asDevServerWrapsIt = createMemo(() => (<Section name={'InviteLinks'} noDelimiter />));
      const section = unwrapSolidElement(asDevServerWrapsIt as any) as HTMLElement;

      expect(typeof section.querySelector).toBe('function');
      expect(appendSectionContent(section).parentElement)
      .toBe(section.querySelector('.sidebar-left-section'));

      dispose();
    });
  });

  test('says what is wrong when the section renders no content at all', () => {
    const section = (<Section noContent />) as HTMLElement;

    expect(() => appendSectionContent(section)).toThrow(/no content element/);
  });
});
