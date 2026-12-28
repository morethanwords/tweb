import {Accessor} from 'solid-js';

import {GlobalPrivacySettings, InputPrivacyRule} from '@layer';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {logger} from '@lib/logger';

import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppPrivacyMessagesTab} from '@components/solidJsTabs';

import {MessagesTabStateStore, MessagesPrivacyOption, defaultPrivacyRules, privacyRulesInputKey} from '@components/sidebarLeft/tabs/privacy/messages/config';
import {ChosenPeersByType} from '@components/sidebarLeft/tabs/privacy/messages/useStateStore';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import toastError from '@components/toastError';


const log = logger('useSaveSettings');

type AppPrivacyMessagesTabType = typeof AppPrivacyMessagesTab;

type UseSaveSettingsArgs = {
  store: MessagesTabStateStore;
  globalPrivacy: Accessor<GlobalPrivacySettings | undefined>;
  isPaid: Accessor<boolean>;
  hasChanges: Accessor<boolean>;
  chosenPeersByType: Accessor<ChosenPeersByType>;
};

const useSaveSettings = ({store, globalPrivacy, isPaid, hasChanges, chosenPeersByType}: UseSaveSettingsArgs) => {
  const {rootScope} = useHotReloadGuard();
  const [tab] = useSuperTab<AppPrivacyMessagesTabType>();

  const saveGlobalSettings = () => {
    const saved = globalPrivacy();
    if(!saved) return;

    const stars = Number(isPaid() ? store.stars : 0) || 0;
    const requirePremium = store.option === MessagesPrivacyOption.ContactsAndPremium;
    if(
      stars === (Number(saved.noncontact_peers_paid_stars) || 0) &&
      requirePremium === !!saved.pFlags.new_noncontact_peers_require_premium
    ) {
      return;
    }

    const promise = rootScope.managers.appPrivacyManager.editGlobalPrivacySettings({
      noncontact_peers_paid_stars: stars,
      pFlags: {new_noncontact_peers_require_premium: requirePremium || undefined}
    });

    tab.payload.onSaved(promise);

    return promise;
  };

  const savePrivacyRules = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    const rules: InputPrivacyRule[] = [];

    const {chats, users} = chosenPeersByType();

    rules.push(...defaultPrivacyRules);

    if(chats.length) rules.push({
      _: 'inputPrivacyValueAllowChatParticipants',
      chats
    });
    if(users.length) rules.push({
      _: 'inputPrivacyValueAllowUsers',
      users: await Promise.all(users.map((id) => managers.appUsersManager.getUserInput(id)))
    });


    log('saving rules :>> ', rules);

    return managers.appPrivacyManager.setPrivacy(privacyRulesInputKey, rules);
  };


  let isSaving = false;

  const saveAllSettings = async() => {
    if(isSaving || !hasChanges()) return;
    isSaving = true;

    try {
      await Promise.all([
        saveGlobalSettings(),
        isPaid() ? savePrivacyRules() : undefined
      ]);
      tab.close();
    } catch(err) {
      toastError(err as ApiError, 'save messages privacy error', tab.managers);
    } finally {
      isSaving = false; // Idk let the user retry if it somewhy fails)
    }
  };

  return saveAllSettings;
};

export default useSaveSettings;
