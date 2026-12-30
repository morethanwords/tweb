import {createRoot} from 'solid-js';
import {createMutable} from 'solid-js/store';
import type {Poll, PollAnswer} from '@layer';
import type {PollMessageContentProps} from '@components/chat/bubbleParts/pollMessageContent/PollMessageContent';
import {shufflePollOptions} from '@components/chat/bubbleParts/pollMessageContent/shuffle';
import {usePollOptionsStore} from '@components/chat/bubbleParts/pollMessageContent/usePollOptionsStore';
import {linkToPollOption, pollOptionToLink} from '@components/chat/bubbleParts/pollMessageContent/pollToOptionLink';
import seededBytes from '@/tests/helpers/seededBytes';

const userId = 5_012_345_678;
const pollId = '5345288762455763321';
const opaque = 'ff0080 ff0081 ff00 8000 00 30';
const order = '8000 30 ff0080 ff0081 ff00 00';

function answers(options: string): PollAnswer.pollAnswer[] {
  return options.split(' ').map((hex, index) => ({
    _: 'pollAnswer',
    option: Uint8Array.from(Buffer.from(hex, 'hex')),
    text: {_: 'textWithEntities', text: `Choice ${index + 1}`, entities: []}
  }));
}

function optionHex(answer: PollAnswer.pollAnswer) {
  return Buffer.from(answer.option).toString('hex');
}

// Python zlib vectors for tdesktop history_view_poll.cpp:200–207,3112–3123.
test.each([
  {userId: 123, pollId: 456, input: '30 31 32 33 34', expected: '34 32 31 30 33'},
  {userId: 123, pollId, input: opaque, expected: 'ff00 8000 00 30 ff0080 ff0081'},
  {userId, pollId, input: opaque, expected: order},
  {userId, pollId: '5345288762455763322', input: opaque, expected: '00 8000 ff0080 30 ff0081 ff00'},
  {
    // All four keys have CRC32 0xd385c51d, including a strict prefix of another key.
    userId: 123,
    pollId: 456,
    input: '00ff45e26e0b 0080e88ed4cb 00015e3d6b511cdf4421 00015e3d6b51',
    expected: '00015e3d6b51 00015e3d6b511cdf4421 0080e88ed4cb 00ff45e26e0b'
  }
])('matches Desktop for user $userId, poll $pollId, options $input', ({userId, pollId, input, expected}) => {
  const shuffled = shufflePollOptions({userId, pollId, options: answers(input)});
  expect(shuffled.map(optionHex)).toEqual(expected.split(' '));
});

function openPoll(pFlags: Poll['pFlags']) {
  const poll: Poll = {
    _: 'poll',
    id: pollId,
    hash: 1,
    pFlags,
    question: {_: 'textWithEntities', text: 'Which one?', entities: []},
    answers: answers(opaque)
  };
  const props = createMutable({poll} as PollMessageContentProps);
  return createRoot((dispose) => {
    onTestFinished(dispose);
    const [rows, , findOptionIndex] = usePollOptionsStore({props, userId});
    return {props, rows, findOptionIndex};
  });
}

test.each([
  {viewer: 'creator of a shuffled poll', flags: {creator: true, shuffle_answers: true}},
  {viewer: 'voter in an unshuffled poll', flags: {}}
] as const)('keeps server order for the $viewer', ({flags}) => {
  expect(openPoll(flags).rows.map(optionHex)).toEqual(opaque.split(' '));
});

test('editing a shuffled answer keeps its row for keyboard focus', () => {
  const {props, rows, findOptionIndex} = openPoll({shuffle_answers: true});
  expect(rows.map(optionHex)).toEqual(order.split(' '));
  const focused = rows[3];
  const chosen = focused.option;
  const updated = answers(opaque);
  updated[1].text.text = 'Tuesday at noon';
  props.poll = {...props.poll, answers: updated};

  expect(findOptionIndex(chosen)).toBe(3);
  expect(findOptionIndex(updated[1].option)).toBe(3);
  expect(rows[3]).toBe(focused);
  expect(rows[3].text.text).toBe('Tuesday at noon');
  expect(rows.map(optionHex)).toEqual(order.split(' '));
});

test('a pending choice follows its bytes as other answers disappear and arrive', () => {
  const {props, rows, findOptionIndex} = openPoll({shuffle_answers: true, multiple_choice: true, open_answers: true, public_voters: true});
  const removed = rows[0].option;
  const chosen = rows[3].option;
  const remaining = 'ff0080 ff0081 ff00 00 30';
  props.poll = {...props.poll, answers: answers(remaining)};

  expect(rows.map(optionHex)).toEqual(['30', 'ff0080', 'ff0081', 'ff00', '00']);
  expect(findOptionIndex(removed)).toBe(-1);
  expect(findOptionIndex(chosen)).toBe(2);

  props.poll = {...props.poll, answers: answers(remaining + ' ff0082')};
  expect(optionHex(rows[findOptionIndex(chosen)])).toBe('ff0081');
  expect(findOptionIndex(Uint8Array.of(0xff, 0, 0x82))).toBe(rows.length - 1);
});

describe('poll option links', () => {
  const ascii = new TextEncoder();

  // RFC 4648 §§4, 10. Telegram Desktop omits padding in data/data_poll.cpp:589.
  test.each<[string, Uint8Array]>([
    ['Zg', ascii.encode('f')],
    ['Zm8', ascii.encode('fo')],
    ['Zm9vYmFy', ascii.encode('foobar')],
    ['AA+/AA', Uint8Array.of(0, 0x0f, 0xbf, 0)]
  ])('reads and writes the unpadded Base64 value %s', (value, option) => {
    expect(linkToPollOption(value)).toStrictEqual(option);
    expect(pollOptionToLink(option)).toBe(value);
  });

  test('round-trips binary options from 1 to 32 bytes', () => {
    const bytes = seededBytes(32, 4648);
    for(let length = 1; length <= 32; ++length) {
      const option = bytes.slice(0, length);
      const value = pollOptionToLink(option.slice());
      expect(linkToPollOption(value), `length=${length}`).toStrictEqual(option);
    }
  });
});
