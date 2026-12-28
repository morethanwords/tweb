import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppUsersManager} from '@appManagers/appUsersManager';
import {MessageEntity} from '@layer';

const ME = 1 as UserId, KNOWN = 7 as UserId, UNKNOWN = 8 as UserId;

function setup() {
  const users = new AppUsersManager();
  Object.assign(users, {
    users: {[KNOWN]: {_: 'user', pFlags: {}, id: KNOWN, access_hash: 'known'}},
    rootScope: {myId: ME.toPeerId(false)}
  });
  const manager = new AppMessagesManager();
  Object.assign(manager, {appUsersManager: users});
  return manager;
}

const mention = (offset: number, user_id: UserId): MessageEntity => ({_: 'messageEntityMentionName', offset, length: 3, user_id});

test('a mention of a person this account does not know goes as plain text, the rest as it was', () => {
  const bold: MessageEntity = {_: 'messageEntityBold', offset: 0, length: 3};
  expect(setup().getInputEntities([bold, mention(4, UNKNOWN), mention(8, KNOWN), mention(12, ME)])).toEqual([
    bold,
    {_: 'inputMessageEntityMentionName', offset: 8, length: 3, user_id: {_: 'inputUser', user_id: KNOWN, access_hash: 'known'}},
    {_: 'inputMessageEntityMentionName', offset: 12, length: 3, user_id: {_: 'inputUserSelf'}}
  ]);
  expect(setup().getInputEntities([mention(0, UNKNOWN)])).toBeUndefined();
});
