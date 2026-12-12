/*
 * Side-effect module: builds the mock managers and merges the fixtures into the app's state, ADDITIVELY: the sandbox has two homes, `?popups=1` (and `?widgets=1`)
 * where the stores and mirrors are empty, and `showPopupSandbox()` inside a live session whose real data must survive. So fixtures are merged one key at a time
 * (never as a whole-mirror snapshot) and the stores are seeded only when nobody has filled them yet.
 *
 * Standalone, this must run BEFORE the popup modules are pulled in: several read `appState` while their module body evaluates, and a memo that throws on first
 * read stays stale forever. Import order alone holds only on the dev server: in a bundle a chunk evaluates every chunk it imports before its own body, so every
 * sandbox module that reaches into the app imports this first, and `?popups=1` imports it on its own before the sandbox (`src/index.ts`).
 */

import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import {setAppSettingsSilent} from '@stores/appSettings';
import {appState, setAppStateSilent} from '@stores/appState';
import {SETTINGS_INIT, STATE_INIT} from '@config/state';
import {IS_SANDBOX_PAGE} from '@config/debug';
import {createMockManagers, mockAppConfig} from './mockManagers';
import {messages, peers, selfUser, SELF_PEER_ID} from './fixtures';

export const mockManagers = createMockManagers();

/** Pushed through the handler the worker's messages land in; with a `key` it merges into the mirror instead of replacing it, which keeps a live session's cached peers and messages */
export function seedMirror(name: string, key: string, value: any) {
  (apiManagerProxy as any).onMirrorTask({
    name,
    key,
    value,
    accountNumber: getCurrentAccount()
  });
}

function seedFixtureMirrors() {
  for(const peerId in peers) {
    seedMirror('peers', peerId, peers[peerId]);
  }

  const globalKey = apiManagerProxy.getGlobalHistoryMessagesStorage();
  for(const message of messages) {
    // the proxy reroutes legacy (private-chat) mids to the global storage on read, so mirror into both
    for(const storageKey of [apiManagerProxy.getHistoryMessagesStorage(message.peerId), globalKey]) {
      seedMirror('messages', joinDeepPath(storageKey, message.mid), message);
    }
  }
}

/**
 * True when the app booted normally and owns the stores, the theme and the language pack. Taken from the entry point, not sniffed off the stores:
 * that is a race on a login page, and the standalone branch would overwrite the running app's settings, state and managers with fixtures.
 */
export const isLiveSession = !IS_SANDBOX_PAGE;

if(!isLiveSession) {
  rootScope.managers = mockManagers.managers;
  rootScope.myId = SELF_PEER_ID;
  rootScope.premium = !!selfUser.pFlags.premium;

  setAppSettingsSilent(SETTINGS_INIT);
  setAppStateSilent({...STATE_INIT, appConfig: mockAppConfig});
} else if(!appState.appConfig) {
  setAppStateSilent('appConfig', mockAppConfig);
}

seedFixtureMirrors();
