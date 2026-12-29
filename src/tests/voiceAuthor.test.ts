import {expect, test} from 'vitest';
import '@helpers/peerIdPolyfill';
import getVoiceAuthor from '@appManagers/utils/messages/getVoiceAuthor';
import type {Message} from '@layer';

const [ME, SENDER, AUTHOR] = [1, 2, 3].map((id) => (id as UserId).toPeerId(false));
const header = {_: 'messageFwdHeader', pFlags: {}, date: 0} as const;
const message = (fields: Partial<Message.message>) => ({_: 'message', fromId: SENDER, pFlags: {}, ...fields}) as Message.message;

test.each([
  ['its sender', message({}), {peerId: SENDER}],
  ['the author of one forwarded here', message({fwd_from: header, fwdFromId: AUTHOR}), {peerId: AUTHOR}],
  ['the name of an author who hid the account', message({fwd_from: {...header, from_name: 'Hidden'}}), {name: 'Hidden'}],
  ['oneself for one I forwarded', message({fromId: ME, pFlags: {out: true}, fwd_from: header, fwdFromId: AUTHOR}), {peerId: ME}]
])('the player names %s', (_, played, author) => {
  expect(getVoiceAuthor(played)).toEqual(author);
});
