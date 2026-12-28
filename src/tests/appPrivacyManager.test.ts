import {describe, expect, it, vi} from 'vitest';
import {GlobalPrivacySettings, PrivacyKey, PrivacyRule} from '@layer';
import {AppPrivacyManager} from '@appManagers/appPrivacyManager';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import convertInputKeyToKey from '@helpers/string/convertInputKeyToKey';
import createDeferredCalls, {DeferredCall} from '@/tests/helpers/deferredCalls';

function createManager(invokeApi: (method: string, params?: any) => Promise<any>) {
  let onUpdatePrivacy: (update: any) => void;
  const manager = new AppPrivacyManager();
  const apiManager = {invokeApi: vi.fn(invokeApi)};
  const reloadContactsStatuses = vi.fn().mockResolvedValue(undefined);
  const getApiUsers = vi.fn().mockResolvedValue([]);
  Object.assign(manager as any, {
    rootScope: {addEventListener: noop, dispatchEvent: noop},
    apiUpdatesManager: {
      addMultipleEventsListeners: (listeners: any) => onUpdatePrivacy = listeners.updatePrivacy,
      processLocalUpdate: (update: any) => onUpdatePrivacy(update)
    },
    appStateManager: {getState: () => new Promise(() => {})},
    appUsersManager: {saveApiUsers: noop, hasUser: () => true, reloadContactsStatuses, getApiUsers},
    appChatsManager: {saveApiChats: noop},
    apiManager
  });
  (manager as any).after();

  return {
    manager,
    invokeApi: apiManager.invokeApi,
    reloadContactsStatuses,
    getApiUsers,
    updatePrivacy: (rules: PrivacyRule[], key: PrivacyKey['_'] = 'privacyKeyChatInvite') => {
      onUpdatePrivacy({_: 'updatePrivacy', key: {_: key}, rules});
    }
  };
}

const privacyRules = (rules: PrivacyRule[]) => ({_: 'account.privacyRules', rules, users: [] as any[], chats: [] as any[]});

const OLDER_RULES: PrivacyRule[] = [{_: 'privacyValueAllowContacts'}];
const NEWER_RULES: PrivacyRule[] = [{_: 'privacyValueAllowAll'}];

describe('AppPrivacyManager.setPrivacy', () => {
  it('caches the rules the server keeps', async() => {
    const serverRules: PrivacyRule[] = [{_: 'privacyValueAllowContacts'}, {_: 'privacyValueAllowUsers', users: [1]}];
    const {manager} = createManager(() => Promise.resolve(privacyRules(serverRules)));

    await manager.setPrivacy('inputPrivacyKeyChatInvite', [
      {_: 'inputPrivacyValueAllowContacts'},
      {_: 'inputPrivacyValueAllowUsers', users: [{_: 'inputUser', user_id: 1, access_hash: '0'}]}
    ]);
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(serverRules);
  });
});

async function answerLastFirst(sent: DeferredCall[], answer: (params: any) => any) {
  let answered = 0;
  while(answered < sent.length) {
    const batch = sent.slice(answered);
    answered = sent.length;
    batch.reverse().forEach(({params, deferred}) => deferred.resolve(answer(params)));
    await pause(0);
  }
}

function createSavingManager() {
  const {calls, invokeApi} = createDeferredCalls();
  return {...createManager(invokeApi), sent: calls};
}

describe('AppPrivacyManager: two saves of one key', () => {
  const keptRules = (params: any) => privacyRules(params.rules.map((rule: any) => ({_: convertInputKeyToKey(rule._)})));

  it('caches the rules of the later save, whichever is answered first', async() => {
    const {manager, sent} = createSavingManager();

    const earlier = manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowContacts'}]);
    const later = manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowAll'}]);
    await pause(0);
    await answerLastFirst(sent, keptRules);

    expect(await earlier).toEqual(OLDER_RULES);
    expect(await later).toEqual(NEWER_RULES);
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(NEWER_RULES);
  });

  it('keeps the rules of the earlier save when the later one fails', async() => {
    const {manager, sent} = createSavingManager();

    const earlier = manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowContacts'}]);
    const later = manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowAll'}]);
    later.catch(noop);
    await pause(0);
    sent[0].deferred.resolve(keptRules(sent[0].params));
    await pause(0);
    sent[1].deferred.reject({type: 'PREMIUM_ACCOUNT_REQUIRED'});

    expect(await earlier).toEqual(OLDER_RULES);
    await expect(later).rejects.toMatchObject({type: 'PREMIUM_ACCOUNT_REQUIRED'});
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(OLDER_RULES);
  });

  it('does not hold a save of another key back', async() => {
    const {manager, sent} = createSavingManager();

    manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowContacts'}]);
    manager.setPrivacy('inputPrivacyKeyPhoneCall', [{_: 'inputPrivacyValueAllowAll'}]);
    await pause(0);

    expect(sent.map(({params}) => params.key._)).toEqual(['inputPrivacyKeyChatInvite', 'inputPrivacyKeyPhoneCall']);
  });
});

describe('AppPrivacyManager.getPrivacy', () => {
  it('keeps the rules of an update that comes while they are asked for, and gives them to the caller', async() => {
    const answer = deferredPromise<ReturnType<typeof privacyRules>>();
    const {manager, invokeApi, updatePrivacy} = createManager(() => answer);

    const asked = manager.getPrivacy('inputPrivacyKeyChatInvite');
    updatePrivacy(NEWER_RULES);
    answer.resolve(privacyRules(OLDER_RULES));

    expect(await asked).toEqual(NEWER_RULES);
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(NEWER_RULES);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('keeps the rules of a save answered while they are asked for', async() => {
    const answer = deferredPromise<ReturnType<typeof privacyRules>>();
    const {manager} = createManager((method) => {
      return method === 'account.getPrivacy' ? answer : Promise.resolve(privacyRules(NEWER_RULES));
    });

    const asked = manager.getPrivacy('inputPrivacyKeyChatInvite');
    await manager.setPrivacy('inputPrivacyKeyChatInvite', [{_: 'inputPrivacyValueAllowAll'}]);
    answer.resolve(privacyRules(OLDER_RULES));

    expect(await asked).toEqual(NEWER_RULES);
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(NEWER_RULES);
  });

  it('caches the answer when nothing came meanwhile, and asks again after a request that failed', async() => {
    const {manager, invokeApi} = createManager(vi.fn()
    .mockRejectedValueOnce({type: 'NETWORK_BAD_REQUEST'})
    .mockResolvedValue(privacyRules(OLDER_RULES)));

    await expect(manager.getPrivacy('inputPrivacyKeyChatInvite')).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
    await pause(0);

    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(OLDER_RULES);
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(OLDER_RULES);
    expect(invokeApi).toHaveBeenCalledTimes(2);
  });
});

describe('AppPrivacyManager: asked anew by a screen', () => {
  const OLDER_SETTINGS: GlobalPrivacySettings = {_: 'globalPrivacySettings', pFlags: {}};
  const NEWER_SETTINGS: GlobalPrivacySettings = {_: 'globalPrivacySettings', pFlags: {hide_read_marks: true}};

  it('gives and keeps the rules changed on another device', async() => {
    const {manager, invokeApi, reloadContactsStatuses} = createManager(vi.fn()
    .mockResolvedValueOnce(privacyRules(OLDER_RULES))
    .mockResolvedValue(privacyRules(NEWER_RULES)));
    await manager.getPrivacy('inputPrivacyKeyStatusTimestamp');

    expect(await manager.getPrivacy('inputPrivacyKeyStatusTimestamp', true)).toEqual(NEWER_RULES);
    expect(await manager.getPrivacy('inputPrivacyKeyStatusTimestamp')).toEqual(NEWER_RULES);
    expect(invokeApi).toHaveBeenCalledTimes(2);
    // * others' last seen follows the rules, and the update that may still come tells nothing new
    expect(reloadContactsStatuses).toHaveBeenCalledTimes(1);
  });

  it('keeps what is known when the request fails', async() => {
    const {manager} = createManager(vi.fn()
    .mockResolvedValueOnce(privacyRules(OLDER_RULES))
    .mockResolvedValueOnce(OLDER_SETTINGS)
    .mockRejectedValue({type: 'NETWORK_BAD_REQUEST'}));
    await manager.getPrivacy('inputPrivacyKeyChatInvite');
    await manager.getGlobalPrivacySettings();

    await expect(manager.getPrivacy('inputPrivacyKeyChatInvite', true)).rejects.toBeTruthy();
    await expect(manager.getGlobalPrivacySettings(true)).rejects.toBeTruthy();
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(OLDER_RULES);
    expect(manager.getGlobalPrivacySettings()).toEqual(OLDER_SETTINGS);
  });

  it('gives the global settings changed on another device, the known ones staying at hand meanwhile', async() => {
    const {manager} = createManager(vi.fn()
    .mockResolvedValueOnce(OLDER_SETTINGS)
    .mockResolvedValue(NEWER_SETTINGS));
    await manager.getGlobalPrivacySettings();

    const again = manager.getGlobalPrivacySettings(true);
    expect(manager.getGlobalPrivacySettings()).toBe(OLDER_SETTINGS);
    expect(await again).toEqual(NEWER_SETTINGS);
    expect(manager.getGlobalPrivacySettings()).toEqual(NEWER_SETTINGS);
  });
});

describe('AppPrivacyManager: who sees my last seen changes', () => {
  const NOBODY: PrivacyRule[] = [{_: 'privacyValueDisallowAll'}];
  const EVERYBODY: PrivacyRule[] = [{_: 'privacyValueAllowAll'}];

  async function setup(known: PrivacyRule[]) {
    const created = createManager(() => Promise.resolve(privacyRules(known)));
    await created.manager.getPrivacy('inputPrivacyKeyStatusTimestamp');
    return created;
  }

  it('asks for the contacts\' statuses anew, once for the save and the update that repeats it', async() => {
    const {updatePrivacy, reloadContactsStatuses, getApiUsers} = await setup(NOBODY);

    updatePrivacy(EVERYBODY, 'privacyKeyStatusTimestamp');
    updatePrivacy([{_: 'privacyValueAllowAll'}], 'privacyKeyStatusTimestamp');

    expect(reloadContactsStatuses).toHaveBeenCalledTimes(1);
    expect(getApiUsers).not.toHaveBeenCalled();
  });

  it('asks nothing for the same rules or another key', async() => {
    const {updatePrivacy, reloadContactsStatuses} = await setup(NOBODY);
    updatePrivacy([{_: 'privacyValueDisallowAll'}], 'privacyKeyStatusTimestamp');
    updatePrivacy(NOBODY, 'privacyKeyChatInvite');
    updatePrivacy(EVERYBODY, 'privacyKeyChatInvite');
    expect(reloadContactsStatuses).not.toHaveBeenCalled();
  });

  it('asks for them after a change of rules not read here before', () => {
    const {updatePrivacy, reloadContactsStatuses} = createManager(() => Promise.resolve(privacyRules(NOBODY)));
    updatePrivacy(EVERYBODY, 'privacyKeyStatusTimestamp');
    expect(reloadContactsStatuses).toHaveBeenCalledTimes(1);
  });

  it('asks for the ones it is no longer hidden from', async() => {
    const {updatePrivacy, getApiUsers} = await setup([{_: 'privacyValueDisallowUsers', users: [10, 20]}, ...EVERYBODY]);

    updatePrivacy([{_: 'privacyValueDisallowUsers', users: [20]}, ...EVERYBODY], 'privacyKeyStatusTimestamp');

    expect(getApiUsers).toHaveBeenCalledExactlyOnceWith([10]);
  });
});

describe('AppPrivacyManager.getGlobalPrivacySettings', () => {
  it('keeps the settings of a save answered while they are asked for, and gives them to the caller', async() => {
    const {manager, sent} = createSavingManager();
    const older: GlobalPrivacySettings = {_: 'globalPrivacySettings', pFlags: {}};

    const asked = manager.getGlobalPrivacySettings();
    const saved = manager.editGlobalPrivacySettings({pFlags: {hide_read_marks: true}});
    await pause(0);
    sent[1].deferred.resolve(older);
    await pause(0);
    sent[2].deferred.resolve(sent[2].params.settings);
    const kept = await saved;
    sent[0].deferred.resolve(older);

    expect(kept.pFlags).toEqual({hide_read_marks: true});
    expect(await asked).toBe(kept);
    expect(manager.getGlobalPrivacySettings()).toBe(kept);
  });
});

describe('AppPrivacyManager.clear', () => {
  it('has the rules asked for anew once their updates could have been missed', async() => {
    let rules = OLDER_RULES;
    const {manager} = createManager(async() => privacyRules(rules));
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(OLDER_RULES);

    rules = NEWER_RULES;
    // * as `apiUpdatesManager` does after a difference too long
    manager.clear?.();
    expect(await manager.getPrivacy('inputPrivacyKeyChatInvite')).toEqual(NEWER_RULES);
  });

  it.each([['the first request', false], ['a refresh', true]])('is not undone by the answer of %s sent before it', async(_, isRefresh) => {
    const answers: ((rules: PrivacyRule[]) => void)[] = [];
    const {manager} = createManager(() => new Promise((resolve) => answers.push((rules) => resolve(privacyRules(rules)))));
    let asked = manager.getPrivacy('inputPrivacyKeyChatInvite');
    if(isRefresh) {
      answers.shift()!([{_: 'privacyValueDisallowAll'}]);
      await asked;
      asked = manager.getPrivacy('inputPrivacyKeyChatInvite', true);
    }

    manager.clear();
    answers.shift()!(OLDER_RULES);
    await asked;

    const again = manager.getPrivacy('inputPrivacyKeyChatInvite');
    expect(answers).toHaveLength(1);
    answers[0](NEWER_RULES);
    expect(await again).toEqual(NEWER_RULES);
  });
});

describe('AppPrivacyManager.editGlobalPrivacySettings', () => {
  function createAccount(settings: Partial<GlobalPrivacySettings>) {
    let account: GlobalPrivacySettings = {_: 'globalPrivacySettings', pFlags: {}, ...settings};
    const created = createManager(async(method, params) => {
      if(method === 'account.setGlobalPrivacySettings') account = structuredClone(params.settings);
      return structuredClone(account);
    });
    return {...created, onServer: () => account, changeElsewhere: (settings: GlobalPrivacySettings) => account = settings};
  }

  it('keeps what another device changed since the settings were cached', async() => {
    const {manager, onServer, changeElsewhere} = createAccount({});
    await manager.getGlobalPrivacySettings();
    changeElsewhere({_: 'globalPrivacySettings', pFlags: {hide_read_marks: true}, noncontact_peers_paid_stars: 50});

    await manager.editGlobalPrivacySettings({pFlags: {keep_archived_unmuted: true}});

    expect(onServer()).toEqual({
      _: 'globalPrivacySettings',
      pFlags: {hide_read_marks: true, keep_archived_unmuted: true},
      noncontact_peers_paid_stars: 50
    });
    expect(manager.getGlobalPrivacySettings()).toEqual(onServer());
  });

  it('keeps both of two edits made one right after the other', async() => {
    const {manager, onServer} = createAccount({});

    await Promise.all([
      manager.editGlobalPrivacySettings({pFlags: {hide_read_marks: true}}),
      manager.editGlobalPrivacySettings({noncontact_peers_paid_stars: 50})
    ]);

    expect(onServer()).toMatchObject({pFlags: {hide_read_marks: true}, noncontact_peers_paid_stars: 50});
  });

  it('clears an edited flag given as undefined', async() => {
    const {manager, onServer} = createAccount({
      pFlags: {hide_read_marks: true, display_gifts_button: true},
      disallowed_gifts: {_: 'disallowedGiftsSettings', pFlags: {disallow_premium_gifts: true, disallow_unique_stargifts: true}}
    });

    await manager.editGlobalPrivacySettings({
      pFlags: {display_gifts_button: undefined},
      disallowed_gifts: {_: 'disallowedGiftsSettings', pFlags: {disallow_premium_gifts: undefined}}
    });

    expect(onServer().pFlags.display_gifts_button).toBeUndefined();
    expect(onServer().pFlags.hide_read_marks).toBe(true);
    expect(onServer().disallowed_gifts?.pFlags).toEqual({disallow_unique_stargifts: true});
  });
});
