import {describe, expect, it} from 'vitest';
import type {MessageEntity, PageBlock} from '@layer';
import {parsePastedMarkdown} from '@components/chat/inputEditor/markdownPaste';
import {telegramTextToTiptap} from '@components/chat/inputEditor/model';
import {richMessageToTiptap, tiptapToRichMessage} from '@components/chat/inputEditor/richMessage';
import {richMessageToPlainMessage} from '@lib/richMessage';
import parseMarkdownToPage from '@lib/richTextProcessor/parseMarkdownToPage';
import {bold, cell, paragraph, plain, richMessage} from '@/tests/helpers/richText';

describe('article content through the composer', () => {
  it('keeps literal list markers, a blank line and a multiline quote on the plain → rich → plain path', () => {
    const text = '1. 🔭\n\n☀️ here\n2. Mars\nDone';
    const quote = '☀️ here\n2. Mars';
    const entities: MessageEntity[] = [
      {_: 'messageEntityBlockquote', pFlags: {}, offset: text.indexOf('☀️'), length: quote.length},
      {_: 'messageEntityItalic', offset: text.indexOf('here'), length: 4},
      {_: 'messageEntityBold', offset: text.indexOf('Mars'), length: 4}
    ];
    const sent = tiptapToRichMessage(telegramTextToTiptap(text, structuredClone(entities))).output;
    const result = richMessageToPlainMessage(sent);
    expect(result.text).toBe(text);
    expect(result.entities).toEqual(expect.arrayContaining(entities));
  });

  it('keeps a multiline merged cell in a compact table separate from its title and neighbours', () => {
    const table: PageBlock = {
      _: 'pageBlockTable', pFlags: {compact: true, bordered: true}, title: bold(plain('Plan')), rows: [
        {_: 'pageTableRow', cells: [
          {...cell('A\n\nB'), rowspan: 2}, {...cell('Days'), colspan: 2}
        ]},
        {_: 'pageTableRow', cells: [cell('Mon'), cell('Tue')]}
      ]
    };
    const source = richMessage([table, paragraph(plain('Next'))]);
    const draft = tiptapToRichMessage(richMessageToTiptap(source), {draft: true}).output;
    const sent = tiptapToRichMessage(richMessageToTiptap(draft)).input;
    expect(sent.blocks).toMatchObject([{
      _: 'pageBlockTable', pFlags: {compact: true}, title: bold(plain('Plan')), rows: [
        {cells: [{text: plain('A\n\nB'), rowspan: 2}, {text: plain('Days'), colspan: 2}]},
        {cells: [cell('Mon'), cell('Tue')]}
      ]
    }, paragraph(plain('Next'))]);
  });

  it('retains the parent number, task state and child order when an imported list changes kind at the same indent', () => {
    const pasted = parsePastedMarkdown('٧. [x] Parent\n   - one\n   - two\n   3. three\n٨. End')!;
    const sent = tiptapToRichMessage(richMessageToTiptap(pasted)).output;
    expect(richMessageToPlainMessage(sent).text).toBe('7. [x] Parent\n  - one\n  - two\n  3. three\n8. End');
  });

  it('keeps escaped pipes and a following list in document order inside a Markdown disclosure', () => {
    const article = parseMarkdownToPage(
      '<details><summary>Options</summary>\nName | Unit | Default\n--- | :---: | ---:\na\\|b | | **42**\n\n- [x] done\n</details>\nAfter'
    );
    expect(article.blocks).toMatchObject([
      {_: 'pageBlockDetails', title: plain('Options'), blocks: [
        {_: 'pageBlockTable', rows: [
          {cells: [{text: plain('Name')}, {text: plain('Unit')}, {text: plain('Default')}]},
          {cells: [{text: plain('a|b')}, {pFlags: {align_center: true}}, {pFlags: {align_right: true}, text: bold(plain('42'))}]}
        ]},
        {_: 'pageBlockList', items: [{pFlags: {checkbox: true, checked: true}, text: plain('done')}]}
      ]},
      paragraph(plain('After'))
    ]);
  });
});
