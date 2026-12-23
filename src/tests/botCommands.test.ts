import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import processPeerFullForCommands from '@components/chat/processPeerFullForCommands';
import {BotCommand, ChatFull} from '@layer';
import {makeBotInfo, makeProfileManager, makeUserFull, startCommand} from '@/tests/helpers/profileManager';
import type {State} from '@config/state';

describe('bot commands', () => {
  it('keeps the complete command list and its server order', () => {
    const botId = 100 as UserId;
    const peerId = botId.toPeerId(false);
    const full = makeUserFull(botId, makeBotInfo(botId, [
      ['start', 'First'],
      ['settings', 'Settings'],
      ['start', 'Second']
    ]));

    expect(processPeerFullForCommands(peerId, full).map(({name, description}) => [name, description])).toEqual([
      ['/start', 'First'],
      ['/settings', 'Settings'],
      ['/start', 'Second']
    ]);
  });

  it('filters commands without reordering commands from multiple bots', () => {
    const firstBotId = 100 as UserId;
    const secondBotId = 200 as UserId;
    const peerId = (300 as ChatId).toPeerId(true);
    const full = {
      _: 'chatFull',
      bot_info: [
        makeBotInfo(firstBotId, [['start', 'First'], ['status', 'Status']]),
        makeBotInfo(secondBotId, [['settings', 'Settings'], ['stop', 'Stop']])
      ]
    } as ChatFull.chatFull;

    expect(processPeerFullForCommands(peerId, full, '/s').map(({peerId, name}) => [peerId, name])).toEqual([
      [firstBotId.toPeerId(false), '/start'],
      [firstBotId.toPeerId(false), '/status'],
      [secondBotId.toPeerId(false), '/settings'],
      [secondBotId.toPeerId(false), '/stop']
    ]);
  });

  it('exposes the ephemeral flag to command autocomplete', () => {
    const botId = 100 as UserId;
    const peerId = (300 as ChatId).toPeerId(true);
    const botInfo = makeBotInfo(botId, [
      ['public', 'Public'],
      ['private', 'Private']
    ]);
    botInfo.commands[1].pFlags.ephemeral = true;

    expect(processPeerFullForCommands(peerId, {
      _: 'chatFull',
      bot_info: [botInfo]
    } as ChatFull.chatFull).map(({name, ephemeral}) => [name, ephemeral])).toEqual([
      ['/public', false],
      ['/private', true]
    ]);
  });

  it('applies updateBotCommands received before the full peer is loaded', async() => {
    const botId = 100 as UserId;
    const peerId = botId.toPeerId(false);
    const {manager, pushToState, updateListeners} = await makeProfileManager(peerId);
    const commands = [{_: 'botCommand', pFlags: {}, command: 'new', description: 'New'}] as BotCommand.botCommand[];

    updateListeners.updateBotCommands({
      _: 'updateBotCommands',
      peer: {_: 'peerUser', user_id: botId},
      bot_id: botId,
      commands
    });

    const full = makeUserFull(botId, makeBotInfo(botId, startCommand));
    expect((manager as any).applyCachedBotCommands(peerId, full)).toBe(true);
    expect(full.bot_info.commands).toBe(commands);
    expect(pushToState).toHaveBeenCalledWith('botCommands', {
      [peerId]: {[botId]: commands}
    });
  });

  it('clears cached commands and notifies the open peer', async() => {
    const botId = 100 as UserId;
    const peerId = botId.toPeerId(false);
    const {dispatchEvent, manager, updateListeners} = await makeProfileManager(peerId);
    const full = makeUserFull(botId, makeBotInfo(botId, startCommand));
    const commands: BotCommand.botCommand[] = [];
    (manager as any).usersFull[botId] = full;

    updateListeners.updateBotCommands({
      _: 'updateBotCommands',
      peer: {_: 'peerUser', user_id: botId},
      bot_id: botId,
      commands
    });

    expect(full.bot_info.commands).toBe(commands);
    expect(dispatchEvent).toHaveBeenCalledWith('user_full_update', botId);
  });

  it('restores cached commands after the manager is restarted', async() => {
    const botId = 100 as UserId;
    const peerId = botId.toPeerId(false);
    const commands = [{_: 'botCommand', pFlags: {}, command: 'new', description: 'New'}] as BotCommand.botCommand[];
    const botCommands: State['botCommands'] = {};
    const {updateListeners} = await makeProfileManager(peerId, botCommands);

    updateListeners.updateBotCommands({
      _: 'updateBotCommands',
      peer: {_: 'peerUser', user_id: botId},
      bot_id: botId,
      commands
    });

    const {manager: restartedManager} = await makeProfileManager(peerId, botCommands);
    const full = makeUserFull(botId, makeBotInfo(botId, startCommand));
    expect((restartedManager as any).applyCachedBotCommands(peerId, full)).toBe(true);
    expect(full.bot_info.commands).toBe(commands);
  });

  it('clears persisted commands together with dialogs but not on initialization', async() => {
    const botId = 100 as UserId;
    const peerId = botId.toPeerId(false);
    const commands = [{_: 'botCommand', pFlags: {}, command: 'new', description: 'New'}] as BotCommand.botCommand[];
    const {manager: profileManager, pushToState} = await makeProfileManager(peerId, {
      [peerId]: {[botId]: commands}
    });
    const messagesManager = new AppMessagesManager();
    const clearDialogs = vi.fn();
    Object.assign(messagesManager as any, {
      appProfileManager: profileManager,
      dialogsStorage: {clear: clearDialogs},
      filtersStorage: {clear: vi.fn()}
    });

    messagesManager.clear(true);
    expect(pushToState).not.toHaveBeenCalled();

    messagesManager.clear();

    expect(clearDialogs).toHaveBeenLastCalledWith(undefined);
    expect(pushToState).toHaveBeenCalledWith('botCommands', {});
    const full = makeUserFull(botId, makeBotInfo(botId, startCommand));
    expect((profileManager as any).applyCachedBotCommands(peerId, full)).toBe(false);
  });
});
