// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ListenerSetter from '@helpers/listenerSetter';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {filterButtonMenuItems} from '@components/buttonMenuToggle';
import AppSavedMusicManager from '@appManagers/appSavedMusicManager';
import apiManagerProxy from '@lib/apiManagerProxy';
import deferred from '@/tests/helpers/deferred';
import type {AccountSavedMusicIds} from '@layer';

/** The attach menu's items, as the composer builds them; the rest of the composer, built after them, is left out */
function getAttachMenuButtons(chat: {isBroadcast: boolean, isMonoforum: boolean}, appSavedMusicManager?: AppSavedMusicManager) {
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: ChatType.Chat, peerId: (100 as ChatId).toPeerId(true), ...chat},
    managers: {appSavedMusicManager},
    excludeParts: {reply: true, emoticons: true, mentionButton: true, scheduled: true, replyMarkup: true, botCommands: true},
    listenerSetter: new ListenerSetter(),
    mountMessageInput: () => {},
    richMessageInput: {toolbar: {createPremiumIndicator: () => document.createElement('span')}}
  });
  const itemsAreBuilt = 'the items are built';
  Object.defineProperty(host, 'attachMenu', {set: () => {throw new Error(itemsAreBuilt);}});
  expect(() => host.constructPeerHelpers()).toThrow(itemsAreBuilt);
  return host.attachMenuButtons as ButtonMenuItemOptionsVerifiable[];
}

test.each([
  ['a group', {isBroadcast: false, isMonoforum: false}, true],
  ['a channel', {isBroadcast: true, isMonoforum: false}, false],
  ['a channel\'s direct messages', {isBroadcast: false, isMonoforum: true}, false]
])('a checklist in %s: offered or not', (_, chat, offered) => {
  const checklist = getAttachMenuButtons(chat).find(({text}) => text === 'Checklist')!;
  expect(checklist.verify!()).toBe(offered);
});

test.each([
  {search: 'music', ids: [], showMusic: true},
  {search: undefined, ids: ['7'], showMusic: true},
  {search: undefined, ids: [], showMusic: false}
])('local attachments stay available during a music refresh (search=$search, ids=$ids)', async({search, ids, showMusic}) => {
  vi.useFakeTimers();
  onTestFinished(() => {vi.useRealTimers();});
  const music = new AppSavedMusicManager();
  const refresh = deferred<AccountSavedMusicIds>();
  const invokeApiSingle = vi.fn().mockResolvedValueOnce({_: 'account.savedMusicIds', ids}).mockReturnValue(refresh.promise);
  Object.assign(music, {apiManager: {invokeApiSingle}});
  await music.getMyIds();
  vi.advanceTimersByTime(60_000);

  vi.mocked(apiManagerProxy.getAppConfig).mockReturnValueOnce({music_search_username: search} as MTAppConfig);
  const local = ['Chat.Input.Attach.PhotoOrVideo', 'Chat.Input.Attach.Document'];
  const buttons = getAttachMenuButtons({isBroadcast: false, isMonoforum: false}, music)
  .filter(({text}) => text && (local.includes(text) || text === 'SharedMusicTab2'));
  const visible = filterButtonMenuItems(buttons).then((items) => items.map(({text}) => text));
  await vi.advanceTimersByTimeAsync(500);
  const beforeReply = await Promise.race([visible, 'pending']);
  refresh.resolve({_: 'account.savedMusicIds', ids});
  expect(await visible).toContain('Chat.Input.Attach.Document');
  expect(beforeReply).toEqual(showMusic ? [...local, 'SharedMusicTab2'] : local);
  expect(invokeApiSingle).toHaveBeenCalledTimes(search ? 1 : 2);
});
