// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import {AppImManager} from '@lib/appImManager';
import type Chat from '@components/chat/chat';

const makeChat = () => ({
  container: document.createElement('div'),
  beforeDestroy: vi.fn(),
  destroy: vi.fn()
});

function setup(count: number) {
  const chats = Array.from({length: count}, makeChat);
  const host = {
    chats: chats.slice(),
    get chat() {
      return this.chats[this.chats.length - 1];
    },
    setPeer: vi.fn(),
    spliceChats: vi.fn()
  };
  const close = (index: number, goBack?: boolean) => {
    AppImManager.prototype.closeChat.call(host as unknown as AppImManager, chats[index] as unknown as Chat, goBack);
  };
  return {host, chats, close};
}

test('a removed chat under the open one goes, and the open one stays', () => {
  const {host, chats, close} = setup(2);

  close(0, false);

  expect(host.chats).toEqual([chats[1]]);
  expect(chats[0].beforeDestroy).toHaveBeenCalledTimes(1);
  expect(chats[1].beforeDestroy).not.toHaveBeenCalled();
  expect(host.setPeer).not.toHaveBeenCalled();
});

test('the open chat, once removed, is emptied', () => {
  const {host, close} = setup(2);

  close(1, false);

  expect(host.setPeer).toHaveBeenCalledExactlyOnceWith({isDeleting: true});
});

test('a list over its chat returns to that chat', () => {
  const {host, close} = setup(2);

  close(1);

  expect(host.spliceChats).toHaveBeenCalledExactlyOnceWith(1);
  expect(host.setPeer).not.toHaveBeenCalled();
});

test('a chat closed already closes nothing else', () => {
  const {host, close} = setup(2);
  host.chats.pop();

  close(1);

  expect(host.setPeer).not.toHaveBeenCalled();
  expect(host.spliceChats).not.toHaveBeenCalled();
});
