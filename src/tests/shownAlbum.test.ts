// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import getShownAlbum from '@appManagers/utils/messages/getShownAlbum';
import wrapGroupedDocuments from '@components/wrappers/groupedDocuments';

vi.hoisted(() => vi.stubGlobal('fetch', async() => new Response('', {status: 404})));
vi.mock('@components/wrappers/document', () => ({default: async() => document.createElement('div')}));
vi.mock('@components/translatableMessage', () => ({default: vi.fn()}));

/** An album of `length` parts with the ids from 1, each with its id for a caption where `captioned` has it */
function makeAlbum(length: number, withheld: number[], captioned: number[] = []) {
  return Array.from({length}, (_, idx) => ({
    _: 'message',
    mid: idx + 1,
    peerId: 1,
    grouped_id: '1',
    pFlags: {},
    message: captioned.includes(idx + 1) ? '' + (idx + 1) : '',
    restriction_reason: withheld.includes(idx + 1) ? [{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}] : undefined
  } as any as Message.message));
}

const getMids = (messages: Message.message[]) => messages.map(({mid}) => mid);

// tdesktop's Element::refreshMedia and GroupedMedia
test.each([
  ['nothing is withheld', [], [1, 2, 3, 4]],
  ['parts are withheld', [2, 4], [1, 3]],
  ['only the first one is not withheld', [2, 3, 4], [1]],
  ['the first part is withheld: it stands for the rest', [1], [1]],
  ['all are withheld', [1, 2, 3, 4], [1]]
])('an album shows of its parts, when %s', (_, withheld, shown) => {
  expect(getMids(getShownAlbum(makeAlbum(4, withheld)))).toEqual(shown);
});

test('the caption of a withheld part neither shows nor hides the one of a part shown', () => {
  expect(getGroupedText(getShownAlbum(makeAlbum(3, [2], [2])))).toBeUndefined();
  expect(getGroupedText(getShownAlbum(makeAlbum(3, [2], [2, 3])))?.message).toBe('3');
});

test.each([
  [[2], ['1', '3'], true],
  [[2, 3], ['1'], false]
])('files of an album with %s withheld are laid out without them', async(withheld, shown, isGrouped) => {
  const album = makeAlbum(3, withheld);
  const bubble = document.createElement('div'), messageDiv = document.createElement('div');
  await wrapGroupedDocuments({
    albumMustBeRenderedFull: true,
    message: album[0],
    bubble,
    messageDiv,
    chat: {getMidsByMid: async() => getMids(album), getMessageByPeer: (_: PeerId, mid: number) => album[mid - 1]}
  } as any);

  const containers = [...messageDiv.children] as HTMLElement[];
  expect(containers.map(({dataset}) => dataset.mid)).toEqual(shown);
  expect(containers[containers.length - 1].classList.contains('is-last')).toBe(true);
  expect(bubble.classList.contains('is-grouped')).toBe(isGrouped);
  expect(containers.some((container) => container.classList.contains('grouped-item'))).toBe(isGrouped);
});
