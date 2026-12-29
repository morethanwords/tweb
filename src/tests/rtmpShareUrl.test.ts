import type {Chat, Username} from '@layer';
import {getRtmpShareUrl} from '@lib/rtmp/url';

const channel = (fields: Partial<Chat.channel>) => ({_: 'channel', id: 100, pFlags: {}, ...fields}) as Chat.channel;
const username = (name: string, active: boolean): Username => ({_: 'username', pFlags: active ? {active: true} : {}, username: name});

test('a channel with several usernames shares its stream by the first active one', () => {
  const chat = channel({usernames: [username('sleeping', false), username('awake', true), username('second', true)]});
  expect(getRtmpShareUrl(chat)).toBe('https://t.me/awake?livestream');
});

test('a channel with one username shares its stream by it, one with none by its id', () => {
  expect(getRtmpShareUrl(channel({username: 'single'}))).toBe('https://t.me/single?livestream');
  expect(getRtmpShareUrl(channel({}))).toBe('https://t.me/c/100?livestream');
});
