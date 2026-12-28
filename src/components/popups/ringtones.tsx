import {createEffect, createMemo, createSignal, createUniqueId, JSX} from 'solid-js';
import type {NotificationSound} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {RingtonesLimits} from '@appManagers/appRingtonesManager';
import type {AppManagers} from '@lib/managers';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import I18n, {i18n} from '@lib/langPack';
import RadioFormTsx, {RadioFormTsxValue} from '@components/radioFormTsx';
import Section from '@components/section';
import Button from '@components/buttonTsx';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import confirmationPopup from '@components/confirmationPopup';
import requestFile from '@helpers/files/requestFile';
import formatBytes from '@helpers/formatBytes';
import {formatFullSentTime} from '@helpers/date';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import noop from '@helpers/noop';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import Modes from '@config/modes';
import {EXTENSION_MIME_TYPE_MAP} from '@environment/mimeTypeMap';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {useAppSettings} from '@stores/appSettings';
import {SETTINGS_INIT} from '@config/state';

import '@components/popups/ringtones.scss';

const DEFAULT = 'default';
const NONE = 'none';

// * as tdesktop's `ExtractRingtoneName`
export function wrapRingtoneName(doc: MyDocument): string | HTMLElement {
  // * a voice message's is the app's own technical one
  const fileName = doc.type !== 'voice' && doc.file_name;
  if(fileName) {
    const dot = fileName.lastIndexOf('.');
    return dot > 0 ? fileName.slice(0, dot) : fileName;
  }

  const span = document.createElement('span');
  span.append(i18n(doc.type === 'voice' ? 'AttachAudio' : 'Ringtones.AudioFile'), ' ', formatFullSentTime(doc.date));
  return span;
}

/** The account's own ringtones, asked for once `when` says they are needed; none while they are on their way or have failed. */
export function createSavedRingtones(managers: AppManagers, when: () => boolean = () => true) {
  const [ringtones, setRingtones] = createSignal<MyDocument[]>();
  subscribeOn(rootScope)('saved_ringtones', setRingtones);
  createEffect(() => {
    if(!ringtones() && when()) {
      Promise.resolve(managers.appRingtonesManager.getSavedRingtones()).then(
        (list) => setRingtones((current) => current ?? list),
        noop
      );
    }
  });

  return ringtones;
}

export function wrapNotificationSoundName(sound: NotificationSound | undefined, ringtones: MyDocument[] | undefined): JSX.Element {
  if(sound?._ === 'notificationSoundNone') {
    return i18n('Ringtones.NoSound');
  }

  if(sound?._ === 'notificationSoundRingtone') {
    if(!ringtones) {
      return;
    }

    const ringtone = ringtones.find((doc) => doc.id === '' + sound.id);
    if(ringtone) {
      return wrapRingtoneName(ringtone);
    }
  }

  return i18n('Ringtones.Default');
}

function soundToValue(sound: NotificationSound | undefined): string {
  switch(sound?._) {
    case 'notificationSoundNone':
      return NONE;
    case 'notificationSoundRingtone':
      return '' + sound.id;
    default:
      return DEFAULT;
  }
}

function valueToSound(value: string): NotificationSound {
  switch(value) {
    case DEFAULT:
      return {_: 'notificationSoundDefault'};
    case NONE:
      return {_: 'notificationSoundNone'};
    default:
      return {_: 'notificationSoundRingtone', id: value};
  }
}

export default function showRingtonesPopup(options: {
  sound?: NotificationSound,
  onSave: (sound: NotificationSound) => void,
  managers?: AppManagers
}) {
  createPopup(() => {
    const managers = bindManagersToSession(options.managers ?? rootScope.managers);
    const [appSettings] = useAppSettings();
    const ringtones = createSavedRingtones(managers);
    const [chosen, setChosen] = createSignal(soundToValue(options.sound));
    const [uploading, setUploading] = createSignal(false);
    const titleId = createUniqueId();

    // * a ringtone gone from the list leaves the default chosen, as in tdesktop; with no list to tell by, the choice is kept
    const value = createMemo(() => {
      const value = chosen();
      const list = ringtones();
      if(value === DEFAULT || value === NONE || !list || list.some((doc) => doc.id === value)) {
        return value;
      }

      return DEFAULT;
    });

    const play = (value: string) => {
      const {uiNotificationsManager} = hotReloadGuard;
      uiNotificationsManager.cancelSound();
      if(value === NONE) {
        return;
      }

      // * heard even with the notification sound off: it is what is being picked
      const volume = appSettings.notifications.volume || SETTINGS_INIT.notifications.volume;
      if(value === DEFAULT) uiNotificationsManager.testSound(volume);
      else uiNotificationsManager.playRingtone({volume, ringtoneId: value, managers});
    };

    const choose = (value: string) => {
      setChosen(value);
      play(value);
    };

    // * the click on a radio comes before its `change`, which one already checked does not have: its sound is heard again
    const onListClick = (e: MouseEvent) => {
      const {target} = e;
      if(target instanceof HTMLInputElement && target.value === value()) {
        play(target.value);
      }
    };

    // * a list that has changed is drawn anew, without the row that had the focus
    let list!: HTMLDivElement;
    const refocusChosen = () => {
      if(Modes.a11y) refocusIfLost(list.querySelector<HTMLInputElement>('input:checked')!);
    };

    const deleteRingtone = async(docId: DocId) => {
      try {
        await confirmationPopup({
          titleLangKey: 'Ringtones.Delete',
          descriptionLangKey: 'Ringtones.DeleteText',
          button: {langKey: 'Delete', isDanger: true}
        });
      } catch(err) {
        return;
      }

      try {
        await managers.appRingtonesManager.deleteRingtone(docId);
        refocusChosen();
      } catch(err) {
        toastError(err as ApiError, 'delete ringtone', managers);
      }
    };

    const upload = async() => {
      let file: File;
      try {
        file = await requestFile(EXTENSION_MIME_TYPE_MAP.mp3 + ',.mp3');
      } catch(err) {
        return;
      }

      let limits: RingtonesLimits;
      try {
        limits = await managers.appRingtonesManager.getLimits();
      } catch(err) {
        toastError(err as ApiError, 'ringtone limits', managers);
        return;
      }

      const showSizeError = () => toastNew({langPackKey: 'Ringtones.ErrorSize', langPackArguments: [formatBytes(limits.sizeMax)]});
      if(file.size > limits.sizeMax) {
        showSizeError();
        return;
      }

      if((ringtones()?.length ?? 0) >= limits.savedCountMax) {
        toastNew({langPackKey: 'Ringtones.ErrorLimit', langPackArguments: [limits.savedCountMax]});
        return;
      }

      setUploading(true);
      try {
        const doc = await managers.appRingtonesManager.uploadRingtone(file);
        setChosen('' + doc.id);
      } catch(err) {
        const type = (err as ApiError)?.type;
        if(type === 'RINGTONE_DURATION_TOO_LONG') {
          toastNew({
            langPackKey: 'Ringtones.ErrorDuration',
            langPackArguments: [I18n.format('Seconds', true, [limits.durationMax])]
          });
        } else if(type === 'RINGTONE_SIZE_TOO_BIG') {
          showSizeError();
        } else if(type === 'RINGTONE_MIME_INVALID') {
          toastNew({langPackKey: 'Ringtones.ErrorFormat'});
        } else {
          toastError(err as ApiError, 'upload ringtone', managers);
        }
      } finally {
        setUploading(false);
        refocusChosen();
      }
    };

    // * the same objects each time: their rows, one of which may have the focus, are not drawn anew as the list comes
    const fixedValues: RadioFormTsxValue<string>[] = [
      {value: DEFAULT, langPackKey: 'Ringtones.Default'},
      {value: NONE, langPackKey: 'Ringtones.NoSound'}
    ];
    const values = createMemo((): RadioFormTsxValue<string>[] => [
      ...fixedValues,
      ...(ringtones() ?? []).map((doc) => {
        const name = wrapRingtoneName(doc);
        return {
          value: '' + doc.id,
          ...(typeof(name) === 'string' ? {text: name} : {textElement: name}),
          contextMenu: {
            buttons: [{
              icon: 'delete' as const,
              text: 'Delete' as const,
              danger: true,
              onClick: () => deleteRingtone(doc.id)
            }]
          }
        };
      })
    ]);

    return (
      <PopupElement class="popup-ringtones" closable show managers={managers}>
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>{i18n('Notifications.Sound')}</PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Body>
          <PopupElement.Scrollable>
            <Section
              name="Ringtones.Subtitle"
              nameRef={(element) => element.id = titleId}
              caption="Ringtones.About"
              noMarginBottom
            >
              <div ref={list} onClick={onListClick}>
                <RadioFormTsx labelledBy={titleId} values={values()} selected={value()} onChange={choose} />
              </div>
              <Button
                class="btn-primary btn-transparent primary"
                icon="add"
                text="Ringtones.Upload"
                disabled={uploading()}
                onClick={upload}
              />
            </Section>
            <PopupElement.FooterPlaceholder />
          </PopupElement.Scrollable>
        </PopupElement.Body>
        <PopupElement.Footer floating>
          <PopupElement.FooterButton
            color="primary"
            langKey="Save"
            disabled={uploading()}
            callback={() => {
              options.onSave(valueToSound(value()));
            }}
          />
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
