import IS_WEB_AUTHN_SUPPORTED from '@environment/webAuthn';
import {Passkey} from '@layer';
import {getInputPasskeyCredential} from '@appManagers/utils/account/getInputPasskeyResponse';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {toastNew} from '@components/toast';
import showFeatureDetailsPopup from '@components/popups/featureDetails';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type SidebarSlider from '@components/slider';
import type {SetStoreFunction} from 'solid-js/store';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export async function createPasskey() {
  const managers = bindManagersToSession(rootScope.managers);
  const registrationOptions = await managers.appAccountManager.initPasskeyRegistration();
  const publicKeyCredentialCreationOptions = PublicKeyCredential.parseCreationOptionsFromJSON(JSON.parse(registrationOptions.options.data).publicKey);

  try {
    const credential = await navigator.credentials.create({publicKey: publicKeyCredentialCreationOptions});
    const passkey = await managers.appAccountManager.registerPasskey(getInputPasskeyCredential(credential as PublicKeyCredential));
    toastNew({langPackKey: 'Passkey.Created'});
    return passkey;
  } catch(err) {
    console.error('passkey error', err);
    toastNew({langPackKey: 'Passkey.CreationError'});
    throw err;
  }
}

/** The screen of the passkeys, or with none yet the offer to create one, as tdesktop's `ShowPasskeys` */
export async function openPasskeys(
  slider: SidebarSlider,
  [passkeys, setPasskeys]: [Passkey[], SetStoreFunction<Passkey[]>],
  highlightCreate?: boolean
) {
  const open = () => {
    const tab = slider.createTab(hotReloadGuard.tabs.AppPasskeysTab);
    return tab.open({passkeys, setPasskeys}).then(() => tab);
  };

  if(!passkeys.length) {
    showPasskeyPopup((passkey) => {
      setPasskeys([passkey]);
      open();
    });
    return;
  }

  const tab = await open();
  if(highlightCreate) {
    const {highlightSettingsEntry} = await import('@lib/settingsSearch/highlight');
    highlightSettingsEntry(tab, 'Privacy.Passkey.Create');
  }
}

export default function showPasskeyPopup(onCreation?: (passkey: Passkey) => void, isLimitReached?: boolean) {
  showFeatureDetailsPopup({
    rows: [
      {icon: 'key', title: i18n('Passkey.Row1.Title'), subtitle: i18n('Passkey.Row1.Subtitle')},
      {icon: 'faceid', title: i18n('Passkey.Row2.Title'), subtitle: i18n('Passkey.Row2.Subtitle')},
      {icon: 'lock', title: i18n('Passkey.Row3.Title'), subtitle: i18n('Passkey.Row3.Subtitle')}
    ],
    sticker: {
      name: 'key',
      size: 120
    },
    title: i18n('Passkey.Title'),
    subtitle: i18n('Passkey.Subtitle'),
    buttons: IS_WEB_AUTHN_SUPPORTED && !isLimitReached ? [{
      text: i18n('Passkey.Create'),
      onClick: async(close) => {
        try {
          const passkey = await createPasskey();
          close();
          onCreation?.(passkey);
        } catch(err) {
          return false;
        }
      }
    }, {
      text: i18n('Passkey.Skip'),
      onClick: () => {},
      isCancel: true,
      isSecondary: true
    }] : [{
      text: i18n(IS_WEB_AUTHN_SUPPORTED ? 'OK' : 'Passkey.Unsupported'),
      isCancel: true
    }]
  });
}
