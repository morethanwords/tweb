import type {InputPeerNotifySettings, PeerNotifySettings} from '@layer';

/**
 * `account.updateNotifySettings` replaces every field, so the unchanged ones travel along. The sounds come back per
 * platform, and this client's one is the `other` one, as in tdesktop
 */
export default function toInputPeerNotifySettings(settings: PeerNotifySettings): InputPeerNotifySettings {
  return {
    ...settings,
    _: 'inputPeerNotifySettings',
    sound: settings.other_sound,
    stories_sound: settings.stories_other_sound
  };
}
