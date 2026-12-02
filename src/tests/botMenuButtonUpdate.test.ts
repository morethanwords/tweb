import '@helpers/peerIdPolyfill';
import type {BotMenuButton, Update} from '@layer';
import {BOT_ID, makeBotFullWithMenuButton, makeProfileManager, webAppMenuButton} from '@/tests/helpers/profileManager';

/** The profile manager as it starts, with a bot's full profile cached or not */
async function setup(withProfile: boolean) {
  const {manager, dispatchEvent, updateListeners} = await makeProfileManager(BOT_ID.toPeerId(false));
  const userFull = makeBotFullWithMenuButton({_: 'botMenuButtonCommands'});
  (manager as any).usersFull = withProfile ? {[BOT_ID]: userFull} : {};
  dispatchEvent.mockClear();

  return {
    userFull,
    dispatchEvent,
    // * as the server sends it when the bot changes its menu button
    updateMenuButton: (button: BotMenuButton) => updateListeners.updateBotMenuButton?.({_: 'updateBotMenuButton', bot_id: BOT_ID, button} as Update)
  };
}

test('a bot\'s new menu button replaces the one its loaded profile had, and the chat is told', async() => {
  const {userFull, dispatchEvent, updateMenuButton} = await setup(true);

  updateMenuButton(webAppMenuButton);
  expect(userFull.bot_info.menu_button).toEqual(webAppMenuButton);
  expect(dispatchEvent).toHaveBeenCalledWith('user_full_update', BOT_ID);

  updateMenuButton({_: 'botMenuButtonDefault'});
  expect(userFull.bot_info.menu_button).toEqual({_: 'botMenuButtonDefault'});
});

test('a bot whose profile is not loaded gets its menu button with the profile', async() => {
  const {dispatchEvent, updateMenuButton} = await setup(false);
  updateMenuButton(webAppMenuButton);
  expect(dispatchEvent).not.toHaveBeenCalled();
});
