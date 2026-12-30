import I18n, {LangPackKey} from '@lib/langPack';
import {MUTE_UNTIL} from '@appManagers/constants';
import RadioFormTsx from '@components/radioFormTsx';
import showPeerPopup, {PopupPeerButton} from '@components/popups/peer';
import showDatePickerPopup from '@components/popups/datePicker';
import createCommunityAvatarElement from '@components/communities/communityAvatarElement';
import {createComponent, createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import type {NotificationSound} from '@layer';
import toastError from '@components/toastError';
import {getServerTime, getServerTimeMs} from '@stores/serverTime';

const ONE_HOUR = 3600;
const UNMUTE = -2;
const FOREVER = -1;
const CUSTOM = 0;
const times: {value: number, langPackKey: LangPackKey}[] = [{
  value: ONE_HOUR,
  langPackKey: 'ChatList.Mute.1Hour'
}, {
  value: ONE_HOUR * 4,
  langPackKey: 'ChatList.Mute.4Hours'
}, {
  value: ONE_HOUR * 8,
  langPackKey: 'ChatList.Mute.8Hours'
}, {
  value: ONE_HOUR * 24,
  langPackKey: 'ChatList.Mute.1Day'
}, {
  value: ONE_HOUR * 24 * 3,
  langPackKey: 'ChatList.Mute.3Days'
}, {
  value: FOREVER,
  langPackKey: 'ChatList.Mute.Forever'
}, {
  value: CUSTOM,
  langPackKey: 'MuteForPopup'
}];

export default function showMutePopup(
  peerId?: PeerId,
  threadId?: number,
  communityId?: ChatId,
  options?: {addingException: boolean, managers: AppManagers}
) {
  const managers = options?.managers ?? bindManagersToSession(rootScope.managers);

  const communityAvatar = communityId ?
    createCommunityAvatarElement(communityId, 32) :
    undefined;

  const [values, setValues] = createSignal(times);
  const [selected, setSelected] = createSignal(FOREVER);

  const mute = (muteUntil: number) => {
    if(communityId) {
      managers.appCommunitiesManager.muteCommunity(communityId, muteUntil);
    } else if(peerId !== undefined) {
      managers.appMessagesManager.mutePeer({peerId, muteUntil, threadId});
    }
  };

  const buttons: PopupPeerButton[] = [{
    get langKey() {
      return selected() === UNMUTE ? 'ChatList.Context.Unmute' : 'ChatList.Context.Mute';
    },
    callback: () => {
      const time = selected();
      if(time === UNMUTE) {
        mute(0);
        return;
      }

      if(time !== CUSTOM) {
        mute(time === FOREVER ? MUTE_UNTIL : getServerTime() + time);
        return;
      }

      showDatePickerPopup({
        initDate: new Date(getServerTimeMs()),
        addMinutes: true,
        minDate: new Date(getServerTimeMs()),
        now: getServerTimeMs,
        withTime: true,
        btnConfirmLangKey: 'ChatList.Context.Mute',
        onPick: (muteUntil) => {
          // Sending an elapsed timestamp would end an existing mute. A past time picked here only closes the picker, as on iOS.
          if(muteUntil > getServerTime()) {
            mute(muteUntil);
          }
        }
      });
    }
  }];

  const soundTarget = !communityId && peerId !== undefined ? {peerId, threadId} : undefined;
  let sound: NotificationSound | undefined;
  let soundError: ApiError | undefined;
  const onSoundError = (err: ApiError) => toastError(err, 'notification sound', managers);
  const soundLabel = soundTarget && new I18n.IntlElement();
  if(soundTarget && soundLabel) {
    buttons.push({
      langKey: 'Ringtones.SelectTone',
      callback: async() => {
        // * the picker would offer to save the default over the unknown tone
        if(soundError) {
          onSoundError(soundError);
          return;
        }

        const {default: showRingtonesPopup} = await import('@components/popups/ringtones');
        showRingtonesPopup({
          sound,
          managers,
          onSave: (sound) => {
            managers.appNotificationsManager.setPeerSound(soundTarget, sound).catch(onSoundError);
          }
        });
      }
    }, {
      text: soundLabel.element,
      callback: () => {
        managers.appNotificationsManager.setPeerSoundOff(soundTarget, sound?._ !== 'notificationSoundNone')
        .catch(onSoundError);
      }
    });
  }

  const popup = showPeerPopup('popup-mute', {
    managers,
    peerId: communityId ? undefined : peerId,
    avatar: communityAvatar?.element,
    titleLangKey: 'Notifications',
    deferShow: !!soundTarget,
    buttons,
    content: createComponent(RadioFormTsx<number>, {
      get values() { return values(); },
      get selected() { return selected(); },
      onChange: setSelected
    }),
    onCloseAfterTimeout: communityAvatar?.dispose
  });

  if(soundTarget && soundLabel) {
    managers.appNotificationsManager.getPeerSound(soundTarget)
    .catch((err: ApiError) => {
      soundError = err;
      return undefined;
    })
    .then((_sound) => {
      sound = _sound;
      soundLabel.update({key: sound?._ === 'notificationSoundNone' ? 'SoundOn' : 'SoundOff'});
      // getPeerSound loads the chat's own settings and the defaults it inherits.
      if(options?.addingException && !soundError) {
        return managers.appNotificationsManager.isPeerLocalMuted(soundTarget);
      }
    })
    .then((muted) => {
      if(muted) {
        setValues([
          ...times.filter(({value}) => value !== FOREVER),
          {value: UNMUTE, langPackKey: 'ChatList.Context.Unmute'}
        ]);
        setSelected(UNMUTE);
      }
      popup.show();
    }, popup.show);
  }
}
