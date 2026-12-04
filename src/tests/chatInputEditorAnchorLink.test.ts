import '@/tests/mocks/chatInputEditorNodes';
import type {PageBlock, RichText} from '@layer';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {anchor, bold, concat, details, paragraph, PART_TARGET, plain, richMessage, textUrl} from '@/tests/helpers/richText';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import {richMessageToTiptap, richTextLinkHref} from '@components/chat/inputEditor/richMessage';

/*
 * A named target of a rich message (`textAnchor`, in the composer a link to itself, `#name`) given another address,
 * in the link dialog or from the formatting, goes out as the target around a link there (`textAnchor` holding
 * `textUrl`): it went out as the target alone, the new address dropped without a word. The target stays the one it
 * was, text and all, for the message's links to it (`#name`) to lead there and show it.
 */
const NEW_URL = 'https://telegram.org';
const OWN_URL = '#part';
const PART = PART_TARGET;
const target = (text: RichText) => anchor(PART.name, text);
const PART_TEXT = PART.text;
// * the target "Part" all of it a link to NEW_URL, as it comes
const PART_LINKED = target(textUrl(PART_TEXT, NEW_URL));
// * the target "Part one", "one" a link to `url`
const partOneLinkedTo = (url: string) => target(concat(plain('Part '), textUrl(plain('one'), url)));
// * a link to the target, then the target, "Part" at 5…9; as it goes out untouched
const LINK_TO_TARGET = textUrl(plain('See '), OWN_URL);
const LINKED_TARGET = [LINK_TO_TARGET, PART];
const LINKED_TARGET_RANGE = [5, 9] as const;
const LINK_TO_TARGET_SENT = '[See ](#part)';
// * the target "Part", untouched, as it goes out
const TARGET_SENT = '#part{Part}';
const LINKED_TARGET_SENT = `${LINK_TO_TARGET_SENT}${TARGET_SENT}`;
// * the target "Part" given NEW_URL, as it goes out
const PART_AT_NEW_URL = `#part{[Part](${NEW_URL})}`;
// * "one" of the target "Part one" given NEW_URL, as it goes out
const PART_ONE_AT_NEW_URL = `#part{Part [one](${NEW_URL})}`;

/** A rich text as it reads: `#name{…}` for a target, `[text](address)` for a link */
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

/** the composer, loaded with a paragraph of `texts`; `sent` reads the paragraph as it goes out */
const mount = (...texts: RichText[]) => {
  const {editor} = mountEditor();
  editor.setRichMessage(richMessage([paragraph(concat(...texts))]));
  return {
    editor,
    sent: () => shape((editor.getRichMessage().input.blocks[0] as PageBlock.pageBlockParagraph).text)
  };
};

/** the target's own address given back to it (the second of `LINKED_TARGET`) makes it the target it was */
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

  // * and its own address again leaves it the target it was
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

  // * the link that comes before it, and formatting that crosses from that link into it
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

/*
 * A target holding a link (`textAnchor` around `textUrl`: as the composer sends a target given another address, or
 * as the server wraps a paragraph that holds a link) loads as the target, the link's piece keeping its address: it
 * loaded as an empty marker before the text, and went back out so — the message's links to it no longer showed its
 * text, only scrolled to it, after a draft was reopened or the message edited.
 */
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

  // * code or a date cannot sit under the target's link: the target stays the marker where its text starts
  test.each<[string, RichText]>([
    ['code', {_: 'textFixed', text: PART_TEXT}],
    ['a date', {_: 'textDate', pFlags: {}, date: 1725120000, text: PART_TEXT}]
  ])('with %s beside the link stays a marker before its text', (_, beside) => {
    const {sent} = mount(target(concat(textUrl(plain('Go '), NEW_URL), beside)));
    expect(sent()).toBe(`#part{}[Go ](${NEW_URL})Part`);
  });

  // * as the server wraps a paragraph that holds both: loaded as the target, the inner one would be the marker and its
  // * links would lose its text — the outer one stays the marker, as before links were let in
  test('with another target over text beside the link stays a marker, the inner target kept', () => {
    const {sent} = mount(target(concat(plain('See '), anchor('inner', plain('here')), textUrl(plain(' go'), NEW_URL))));
    expect(sent()).toBe(`#part{}See #inner{here}[ go](${NEW_URL})`);
  });

  // * loaded as the target, the link would be the target's own address and go back out as no link
  test('with a link to itself stays a marker, the link kept', () => {
    const {sent} = mount(partOneLinkedTo(OWN_URL));
    expect(sent()).toBe(`#part{}Part [one](${OWN_URL})`);
  });
});

// * a details title holds no link (it is the toggle), and a pasted one bypasses the editability rules: a target there
// * is the marker it is sent as, where its text starts, with a link inside it or not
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

