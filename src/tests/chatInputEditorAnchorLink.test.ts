import '@/tests/mocks/chatInputEditorNodes';
import type {PageBlock, RichText} from '@layer';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {anchor, bold, concat, details, paragraph, PART_TARGET, plain, richMessage, textUrl} from '@/tests/helpers/richText';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import {richMessageToTiptap, richTextLinkHref} from '@components/chat/inputEditor/richMessage';

const NEW_URL = 'https://telegram.org';
const OWN_URL = '#part';
const PART = PART_TARGET;
const target = (text: RichText) => anchor(PART.name, text);
const PART_TEXT = PART.text;
const PART_LINKED = target(textUrl(PART_TEXT, NEW_URL));
const partOneLinkedTo = (url: string) => target(concat(plain('Part '), textUrl(plain('one'), url)));
const LINK_TO_TARGET = textUrl(plain('See '), OWN_URL);
const LINKED_TARGET = [LINK_TO_TARGET, PART];
const LINKED_TARGET_RANGE = [5, 9] as const;
const LINK_TO_TARGET_SENT = '[See ](#part)';
const TARGET_SENT = '#part{Part}';
const LINKED_TARGET_SENT = `${LINK_TO_TARGET_SENT}${TARGET_SENT}`;
const PART_AT_NEW_URL = `#part{[Part](${NEW_URL})}`;
const PART_ONE_AT_NEW_URL = `#part{Part [one](${NEW_URL})}`;

function shape(text: RichText): string {
  switch(text._) {
    case 'textPlain':
      return text.text;
    case 'textConcat':
      return text.texts.map(shape).join('');
    case 'textAnchor':
      return `#${text.name}{${shape(text.text)}}`;
    case 'textUrl':
    case 'textEmail':
      return `[${shape(text.text)}](${richTextLinkHref(text)})`;
    default:
      return 'text' in text && typeof(text.text) === 'object' ? shape(text.text) : '';
  }
}

const mountEditor = useMountedChatInputEditors();

const mount = (...texts: RichText[]) => {
  const {editor} = mountEditor();
  editor.setRichMessage(richMessage([paragraph(concat(...texts))]));
  return {
    editor,
    sent: () => shape((editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockParagraph).text)
  };
};

function expectOwnAddressAgain({editor, sent}: ReturnType<typeof mount>) {
  expect(editor.updateLinkRange(...LINKED_TARGET_RANGE, OWN_URL)).toBe(true);
  expect(sent()).toBe(LINKED_TARGET_SENT);
}

describe('a named target given another address', () => {
  test.each<[string, (editor: ChatInputEditor) => boolean]>([
    ['in the link dialog', (editor) => editor.updateLinkRange(1, 5, NEW_URL)],
    ['from the formatting', (editor) => {
      editor.restoreSelection({from: 1, to: 5}, false);
      return editor.applyMarkup({type: 'link', href: NEW_URL});
    }]
  ])('%s goes out as the target around a link there', (_, setAddress) => {
    const {editor, sent} = mount(PART);
    expect(sent()).toBe(TARGET_SENT);

    expect(setAddress(editor)).toBe(true);
    expect(sent()).toBe(PART_AT_NEW_URL);
  });

  test('leaves the message\'s other links to it leading to it', () => {
    const mounted = mount(...LINKED_TARGET);
    const {editor, sent} = mounted;

    expect(editor.updateLinkRange(...LINKED_TARGET_RANGE, NEW_URL)).toBe(true);
    expect(sent()).toBe(`${LINK_TO_TARGET_SENT}${PART_AT_NEW_URL}`);
    expectOwnAddressAgain(mounted);
  });

  test('in part stays one target over all its text', () => {
    const {editor, sent} = mount(target(plain('Part one')));
    editor.restoreSelection({from: 6, to: 9}, false);

    expect(editor.applyMarkup({type: 'link', href: NEW_URL})).toBe(true);
    expect(sent()).toBe(PART_ONE_AT_NEW_URL);
  });

  test('to the address of a link next to it stays one target, apart from that link', () => {
    const {editor, sent} = mount(textUrl(concat(plain('Go '), bold(plain('to '))), NEW_URL), target(concat(bold(plain('Pa')), plain('rt'))));
    const linkSent = `[Go to ](${NEW_URL})`;
    expect(sent()).toBe(`${linkSent}${TARGET_SENT}`);

    expect(editor.updateLinkRange(7, 11, NEW_URL)).toBe(true);
    expect(sent()).toBe(`${linkSent}${PART_AT_NEW_URL}`);
  });

  test('its own address over it and a link to it leaves each as it was', () => {
    const {editor, sent} = mount(...LINKED_TARGET);
    editor.restoreSelection({from: 1, to: 9}, false);

    expect(editor.applyMarkup({type: 'link', href: OWN_URL})).toBe(true);
    expect(sent()).toBe(LINKED_TARGET_SENT);
  });
});

describe('a named target holding a link, loaded', () => {
  test.each<[string, RichText, string]>([
    ['a link over all of it', PART_LINKED, PART_AT_NEW_URL],
    ['a link over part of it', partOneLinkedTo(NEW_URL), PART_ONE_AT_NEW_URL],
    ['a link to another target', target(textUrl(PART_TEXT, '#other')), '#part{[Part](#other)}'],
    ['an email', target({_: 'textEmail', text: PART_TEXT, email: 'a@telegram.org'}), '#part{[Part](mailto:a@telegram.org)}']
  ])('with %s stays the target and goes back out as it came', (_, loaded, loadedSent) => {
    const {sent} = mount(LINK_TO_TARGET, loaded);
    expect(sent()).toBe(`${LINK_TO_TARGET_SENT}${loadedSent}`);
  });

  test('given its own address again is the target it was', () => {
    expectOwnAddressAgain(mount(LINK_TO_TARGET, PART_LINKED));
  });

  test.each<[string, RichText]>([
    ['code', {_: 'textFixed', text: PART_TEXT}],
    ['a date', {_: 'textDate', pFlags: {}, date: 1725120000, text: PART_TEXT}]
  ])('with %s beside the link stays a marker before its text', (_, beside) => {
    const {sent} = mount(target(concat(textUrl(plain('Go '), NEW_URL), beside)));
    expect(sent()).toBe(`#part{}[Go ](${NEW_URL})Part`);
  });

  test('with another target over text beside the link stays a marker, the inner target kept', () => {
    const {sent} = mount(target(concat(plain('See '), anchor('inner', plain('here')), textUrl(plain(' go'), NEW_URL))));
    expect(sent()).toBe(`#part{}See #inner{here}[ go](${NEW_URL})`);
  });

  test('with a link to itself stays a marker, the link kept', () => {
    const {sent} = mount(partOneLinkedTo(OWN_URL));
    expect(sent()).toBe(`#part{}Part [one](${OWN_URL})`);
  });
});

test.each<[string, RichText]>([
  ['a link inside it', PART_LINKED],
  ['no link', PART]
])('a target in a pasted details title, with %s, stays its marker', (_, title) => {
  const doc = richMessageToTiptap(richMessage([details(title)]));
  expect(doc.content[0].content[0].content).toEqual([
    {type: 'inlineRichAnchor', attrs: {name: 'part'}},
    {type: 'text', text: 'Part'}
  ]);
});

