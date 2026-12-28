import '@helpers/peerIdPolyfill';
import AppAttachMenuBotsManager from '@appManagers/appAttachMenuBotsManager';
import makeApiManagerMethods from '@/tests/helpers/apiManagerMethods';
import type {AttachMenuBot} from '@layer';

const BOT_ID = 7 as BotId;

function makeManager(cached?: AttachMenuBot) {
  const fresh = {_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'fresh', pFlags: {}, icons: []} as AttachMenuBot;
  const invokeApiSingleProcess = vi.fn(() => Promise.resolve(fresh));
  const manager = Object.create(AppAttachMenuBotsManager.prototype) as AppAttachMenuBotsManager;
  Object.assign(manager as any, {
    attachMenuBots: new Map(cached ? [[BOT_ID, cached]] : []),
    appUsersManager: {
      isAttachMenuBot: () => true,
      getUserInput: () => ({_: 'inputUser', user_id: BOT_ID, access_hash: '1'})
    },
    apiManager: {invokeApiSingleProcess}
  });

  return {manager, invokeApiSingleProcess, fresh};
}

describe('AppAttachMenuBotsManager.getAttachMenuBot', () => {
  const cached = {_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'cached', pFlags: {}, icons: []} as AttachMenuBot;

  it('answers from what it has', async() => {
    const {manager, invokeApiSingleProcess} = makeManager(cached);

    expect(await manager.getAttachMenuBot(BOT_ID)).toBe(cached);
    expect(invokeApiSingleProcess).not.toHaveBeenCalled();
  });

  it('asks the server for one it has not got', async() => {
    const {manager, fresh} = makeManager();

    expect(await manager.getAttachMenuBot(BOT_ID)).toBe(fresh);
  });

  it('asks the server again when told to, as refreshing its icon\'s file reference does', async() => {
    const {manager, invokeApiSingleProcess, fresh} = makeManager(cached);

    expect(await manager.getAttachMenuBot(BOT_ID, true)).toBe(fresh);
    expect(invokeApiSingleProcess).toHaveBeenCalledWith(expect.objectContaining({method: 'messages.getAttachMenuBot'}));
  });
});

describe('AppAttachMenuBotsManager.toggleBotInAttachMenu', () => {
  function setup(answer: () => Promise<unknown>) {
    const manager = new AppAttachMenuBotsManager();
    manager.clear(true);
    const invokeApi = vi.fn((method: string) => method === 'messages.toggleBotInAttachMenu' ?
      answer() :
      Promise.resolve({_: 'attachMenuBots', hash: 1, bots: [], users: []}));
    Object.assign(manager as any, {
      attachMenuBotsArr: [{_: 'attachMenuBot', bot_id: BOT_ID, short_name: 'cached', pFlags: {}, icons: []}],
      appUsersManager: {getUserInput: () => ({_: 'inputUser', user_id: BOT_ID, access_hash: '1'}), saveApiUsers: vi.fn()},
      apiManager: makeApiManagerMethods(invokeApi)
    });

    return {manager, methods: () => invokeApi.mock.calls.map(([method]) => method)};
  }

  it('reads the list of bots again once the server took the change', async() => {
    const {manager, methods} = setup(() => Promise.resolve(true));

    expect(await manager.toggleBotInAttachMenu(BOT_ID, false)).toBe(true);
    expect(methods()).toEqual(['messages.toggleBotInAttachMenu', 'messages.getAttachMenuBots']);
    expect(await manager.getAttachMenuBots()).toEqual([]);
  });

  it('keeps the list it has when the server refuses', async() => {
    const {manager, methods} = setup(() => Promise.reject({type: 'BOT_INVALID'}));

    await expect(manager.toggleBotInAttachMenu(BOT_ID, false)).rejects.toEqual({type: 'BOT_INVALID'});
    expect(methods()).toEqual(['messages.toggleBotInAttachMenu']);
    expect(await manager.getAttachMenuBots()).toHaveLength(1);
  });
});
