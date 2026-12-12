import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import type {BotCommand, BotInfo, BotMenuButton, Update, UserFull} from '@layer';
import type {State} from '@config/state';

export function makeBotInfo(userId: UserId, commands: Array<[string, string]>): BotInfo.botInfo {
  return {
    _: 'botInfo',
    pFlags: {},
    user_id: userId,
    commands: commands.map(([command, description]): BotCommand.botCommand => ({
      _: 'botCommand',
      pFlags: {},
      command,
      description
    }))
  };
}

export function makeUserFull(userId: UserId, botInfo: BotInfo.botInfo): UserFull.userFull {
  return {
    _: 'userFull',
    pFlags: {},
    id: userId,
    bot_info: botInfo
  } as UserFull.userFull;
}

export async function makeProfileManager(peerId: PeerId, botCommands: State['botCommands'] = {}) {
  const manager = new AppProfileManager();
  const dispatchEvent = vi.fn();
  const pushToState = vi.fn();
  let updateListeners: Partial<Record<Update['_'], (update: Update) => void>>;

  Object.assign(manager as any, {
    apiUpdatesManager: {
      addMultipleEventsListeners: (listeners: typeof updateListeners) => updateListeners = listeners
    },
    appPeersManager: {
      getPeerId: () => peerId
    },
    appStateManager: {
      getState: () => Promise.resolve({botCommands}),
      pushToState
    },
    rootScope: {
      addEventListener: vi.fn(),
      dispatchEvent
    }
  });

  await (manager as any).after();
  return {dispatchEvent, manager, pushToState, updateListeners};
}

export const BOT_ID = 777 as BotId;

export const webAppMenuButton: BotMenuButton.botMenuButton = {_: 'botMenuButton', text: 'Open shop', url: 'https://shop.example/'};

export const startCommand: Array<[string, string]> = [['start', 'Start']];

export function makeBotFullWithMenuButton(button: BotMenuButton) {
  return makeUserFull(BOT_ID, {...makeBotInfo(BOT_ID, []), menu_button: button});
}
