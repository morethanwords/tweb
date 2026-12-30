import {GlobalNotifySettingsKey, SETTINGS_INIT} from '@config/state';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import convertInputKeyToKey from '@helpers/string/convertInputKeyToKey';
import createOptimisticSave from '@helpers/createOptimisticSave';
import {NotificationSound, ReactionNotificationsFrom, ReactionsNotifySettings} from '@layer';
import showRingtonesPopup, {createSavedRingtones, wrapNotificationSoundName} from '@components/popups/ringtones';
import {i18n, LangPackKey} from '@lib/langPack';
import {MUTE_UNTIL} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import type {AppManagers} from '@lib/managers';
import {useAppSettings} from '@stores/appSettings';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import RangeSettingSelector from '@components/rangeSettingSelector';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {Accessor, createEffect, createMemo, createSignal, Show} from 'solid-js';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import classNames from '@helpers/string/classNames';
import styles from '@components/sidebarLeft/tabs/notifications.module.scss';
import Button from '@components/buttonTsx';
import cancelEvent from '@helpers/dom/cancelEvent';
import noop from '@helpers/noop';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import IS_NOTIFICATION_SUPPORTED from '@environment/notificationSupport';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppNotificationsTab} from '@components/solidJsTabs/tabs';
import type {NotifyException, NotifySettingsEdit} from '@appManagers/appNotificationsManager';
import confirmationPopup from '@components/confirmationPopup';
import createTypeNotifySettings, {InputNotifyKey} from '@components/sidebarLeft/tabs/notificationsTypeSettings';

// Nothing is saved while Reset All runs, so that it cannot be followed by the old settings; the switches of the chats and of "Other" pressed meanwhile go back after it.
type ResetState = {discards: Set<() => void>, pending: boolean};

const useEditTypeNotifySettings = (inputKey: InputNotifyKey, reset: ResetState) => {
  // not typed with the tab: the settings search would take the switches that save through this for other names of the tab
  const [tab] = useSuperTab();

  return (edit: NotifySettingsEdit) => {
    if(reset.pending) {
      return;
    }

    const {managers} = tab;
    managers.appNotificationsManager.editTypeNotifySettings(inputKey, edit).catch((err: ApiError) => {
      toastError(err, 'save notify settings error', managers);
    });
  };
};

const NotifySection = (props: {
  name: LangPackKey,
  typeText: LangPackKey,
  inputKey: InputNotifyKey,
  reset: ResetState
}) => {
  const [enabled, setEnabled] = createSignal(true);
  const [showPreviews, setShowPreviews] = createSignal(true);
  const [tab] = useSuperTab<typeof AppNotificationsTab>();
  const notifySettings = createTypeNotifySettings(props.inputKey);
  const edit = useEditTypeNotifySettings(props.inputKey, props.reset);
  let saved: {enabled: boolean, showPreviews: boolean};

  createEffect(async() => {
    const _notifySettings = notifySettings();
    if(!_notifySettings) {
      return;
    }

    const muted = await rootScope.managers.appNotificationsManager.isMuted(_notifySettings);
    saved = {enabled: !muted, showPreviews: !!_notifySettings.show_previews};
    setEnabled(saved.enabled);
    setShowPreviews(saved.showPreviews);

    return muted;
  });

  props.reset.discards.add(() => {
    if(saved) {
      setEnabled(saved.enabled);
      setShowPreviews(saved.showPreviews);
    }
  });

  const exceptions = createNotifyExceptions(props.inputKey);
  const tone = createTone(tab.managers, () => notifySettings()?.other_sound, (sound) => edit({sound}));

  return (
    <Section name={props.name}>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={enabled()}
            onChange={(value) => {
              setEnabled(value);
              edit({mute_until: value ? 0 : MUTE_UNTIL});
            }}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n(props.typeText)}</Row.Title>
      </Row>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={showPreviews()}
            onChange={(value) => {
              setShowPreviews(value);
              edit({show_previews: value});
            }}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('MessagePreview')}</Row.Title>
      </Row>
      <Show when={enabled()}>
        <Row clickable={() => notifySettings() && tone.open()}>
          <Row.Title titleRight={notifySettings() && tone.name()} titleRightSecondary titleRightClass={classNames('text-overflow-no-wrap', styles.sound)}>
            {i18n('Ringtones.Tone')}
          </Row.Title>
        </Row>
      </Show>
      <Row clickable={() => exceptions.open()}>
        <Row.Title
          titleRight={<span>{exceptions.list()?.length || ''}</span>}
          titleRightSecondary
        >
          {i18n('NotificationsExceptions')}
        </Row.Title>
      </Row>
    </Section>
  );
};

const createTone = (
  managers: AppManagers,
  sound: Accessor<NotificationSound | undefined>,
  onSave: (sound: NotificationSound) => void
) => {
  const ringtones = createSavedRingtones(managers, () => sound()?._ === 'notificationSoundRingtone');

  return {
    name: () => wrapNotificationSoundName(sound(), ringtones()),
    open: () => showRingtonesPopup({sound: sound(), managers, onSave})
  };
};

const createNotifyExceptions = (inputKey: InputNotifyKey) => {
  const [tab] = useSuperTab<typeof AppNotificationsTab>();
  const [list, setList] = createSignal<NotifyException[]>();
  const key = convertInputKeyToKey<GlobalNotifySettingsKey>(inputKey);

  subscribeOn(rootScope)('notify_exceptions', (event) => {
    if(event.key === key) {
      setList(event.exceptions);
    }
  });

  tab.managers.appNotificationsManager.getNotifyExceptions(inputKey).then(setList);

  return {
    list,
    open: () => tab.slider.createTab(hotReloadGuard.tabs.AppNotificationExceptionsTab).open({inputKey, exceptions: list})
  };
};

// `stories_muted`: false = all, absent = important only (server default), true = off.
const StoriesNotifySection = (props: {reset: ResetState}) => {
  const [enabled, setEnabled] = createSignal(true);
  const [important, setImportant] = createSignal(true);
  const [showSender, setShowSender] = createSignal(true);
  const notifySettings = createTypeNotifySettings('inputNotifyUsers');
  const edit = useEditTypeNotifySettings('inputNotifyUsers', props.reset);

  createEffect(() => {
    const _notifySettings = notifySettings();
    if(!_notifySettings) {
      return;
    }

    const muted = _notifySettings.stories_muted;
    setEnabled(muted === false);
    setImportant(muted !== true);
    setShowSender(!_notifySettings.stories_hide_sender);
  });

  const saveMuted = () => {
    // the choice is made of two switches, one of which would still have its default
    if(notifySettings()) {
      edit({stories_muted: enabled() ? false : (important() ? undefined : true)});
    }
  };

  return (
    <Section name="Stories" caption={!enabled() ? 'NotificationsStoriesImportantInfo' : undefined}>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={enabled()}
            onChange={(value) => {
              setEnabled(value);
              saveMuted();
            }}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('NotificationsStoriesGlobal')}</Row.Title>
      </Row>
      <Show when={!enabled()}>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              checked={important()}
              onChange={(value) => {
                setImportant(value);
                saveMuted();
              }}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('NotificationsStoriesImportant')}</Row.Title>
        </Row>
      </Show>
      <Show when={enabled() || important()}>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              checked={showSender()}
              onChange={(value) => {
                setShowSender(value);
                edit({stories_hide_sender: value ? undefined : true});
              }}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('NotificationsStoriesDisplayAuthor')}</Row.Title>
        </Row>
      </Show>
    </Section>
  );
};

// `ReactionNotificationsFrom`: absent = off, fromContacts, fromAll. `sound` has no UI here, so it is carried through.
type ReactionsFrom = 'off' | 'contacts' | 'all';

const ReactionsNotifySection = (props: {reset: ResetState}) => {
  const [messages, setMessages] = createSignal<ReactionsFrom>('off');
  const [stories, setStories] = createSignal<ReactionsFrom>('off');
  const [pollVotes, setPollVotes] = createSignal<ReactionsFrom>('off');
  const [showPreviews, setShowPreviews] = createSignal(true);
  const [settings, setSettings] = createSignal<ReactionsNotifySettings>();
  const [tab] = useSuperTab<typeof AppNotificationsTab>();

  const fromToStr = (from?: ReactionNotificationsFrom): ReactionsFrom =>
    !from ? 'off' : (from._ === 'reactionNotificationsFromAll' ? 'all' : 'contacts');
  const strToFrom = (v: ReactionsFrom): ReactionNotificationsFrom | undefined =>
    v === 'off' ? undefined :
      v === 'all' ? {_: 'reactionNotificationsFromAll'} : {_: 'reactionNotificationsFromContacts'};

  createEffect(() => {
    const s = settings();
    if(!s) {
      return;
    }

    setMessages(fromToStr(s.messages_notify_from));
    setStories(fromToStr(s.stories_notify_from));
    setPollVotes(fromToStr(s.poll_votes_notify_from));
    setShowPreviews(!!s.show_previews);
  });

  const save = (edit: Partial<ReactionsNotifySettings>) => {
    if(!settings() || props.reset.pending) {
      return;
    }

    const {managers} = tab;
    managers.appNotificationsManager.editReactionsNotifySettings(edit).then(setSettings, (err: ApiError) => {
      toastError(err, 'save reactions notify settings error', managers);
      return managers.appNotificationsManager.getReactionsNotifySettings().then(setSettings);
    }).catch(noop);
  };

  rootScope.managers.appNotificationsManager.getReactionsNotifySettings().then((s) => {
    if(!settings()) {
      setSettings(s);
    }
  });

  subscribeOn(rootScope)('reactions_notify_settings', setSettings);

  subscribeOn(rootScope)('notify_settings_reset', () => {
    setSettings(undefined);
    rootScope.managers.appNotificationsManager.getReactionsNotifySettings().then(setSettings);
  });

  const CategoryRows = (props: {
    title: LangPackKey,
    value: () => ReactionsFrom,
    setValue: (v: ReactionsFrom) => void,
    field: 'messages_notify_from' | 'stories_notify_from' | 'poll_votes_notify_from'
  }) => {
    const set = (v: ReactionsFrom) => {
      props.setValue(v);
      save({[props.field]: strToFrom(v)});
    };

    return (
      <>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              checked={props.value() !== 'off'}
              onChange={(checked) => set(checked ? 'contacts' : 'off')}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n(props.title)}</Row.Title>
        </Row>
        <Show when={props.value() !== 'off'}>
          <Row contextMenu={{
            buttons: [{
              text: 'ReactionsNotifyContacts',
              onClick: () => set('contacts')
            }, {
              text: 'ReactionsNotifyEveryone',
              onClick: () => set('all')
            }]
          }}>
            <Row.Title
              titleRight={i18n(props.value() === 'all' ? 'ReactionsNotifyEveryone' : 'ReactionsNotifyContacts')}
              titleRightSecondary
            >
              {i18n('ReactionsNotifyFrom')}
            </Row.Title>
          </Row>
        </Show>
      </>
    );
  };

  return (
    <Section name="Reactions">
      <CategoryRows title="ReactionsNotifyMessages" value={messages} setValue={setMessages} field="messages_notify_from" />
      <CategoryRows title="ReactionsNotifyStories" value={stories} setValue={setStories} field="stories_notify_from" />
      <CategoryRows title="ReactionsNotifyPollVotes" value={pollVotes} setValue={setPollVotes} field="poll_votes_notify_from" />
      <Show when={messages() !== 'off' || stories() !== 'off' || pollVotes() !== 'off'}>
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              checked={showPreviews()}
              onChange={(value) => {
                setShowPreviews(value);
                save({show_previews: value});
              }}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('NotificationsStoriesDisplayAuthor')}</Row.Title>
        </Row>
      </Show>
    </Section>
  );
};

const OtherSection = (props: {reset: ResetState}) => {
  const [appSettings, setAppSettings] = useAppSettings();
  const [contactJoined, setContactJoined] = createSignal(true);
  const [tab] = useSuperTab<typeof AppNotificationsTab>();
  let saved: boolean | undefined;
  const load = () => rootScope.managers.appNotificationsManager.getContactSignUpNotification().then((enabled) => {
    saved = enabled;
    setContactJoined(enabled);
  });

  props.reset.discards.add(() => {
    if(saved !== undefined) {
      setContactJoined(saved);
    }
  });

  const saveContactJoined = createOptimisticSave((enabled: boolean) => {
    const {managers} = tab;
    return managers.appNotificationsManager.setContactSignUpNotification(!enabled).then(() => {
      saved = enabled;
    }, (err: ApiError) => {
      toastError(err, 'save contact sign up notification error', managers);
      throw err;
    });
  }, setContactJoined);

  const save = (enabled: boolean) => {
    setContactJoined(enabled);
    if(props.reset.pending || saved === undefined) {
      return;
    }

    saveContactJoined(enabled, !enabled);
  };

  load();
  subscribeOn(rootScope)('notify_settings_reset', load);

  return (
    <Section name="NotificationsOther">
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={contactJoined()}
            onChange={save}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('ContactJoined')}</Row.Title>
      </Row>
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={appSettings.notifications.pinnedMessages}
            onChange={(value) => setAppSettings('notifications', 'pinnedMessages', value)}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('PinnedMessages')}</Row.Title>
      </Row>
    </Section>
  );
};

const NotificationsSection = () => {
  const {uiNotificationsManager} = useHotReloadGuard();
  const [appSettings, setAppSettings] = useAppSettings();
  const [permission, setPermission] = createSignal<NotificationPermission>(
    IS_NOTIFICATION_SUPPORTED ? Notification.permission : 'denied'
  );
  const isGranted = createMemo(() => permission() === 'granted');
  const {hasMultipleAccounts} = uiNotificationsManager;

  const onClick = (e: MouseEvent) => {
    cancelEvent(e);
    if(!IS_NOTIFICATION_SUPPORTED) {
      toastNew({langPackKey: 'Notifications.Restricted'});
      return;
    }

    Notification.requestPermission().then((permission) => {
      setPermission(permission);
      if(permission === 'granted') {
        uiNotificationsManager.onPushConditionsChange();
      } else {
        throw 1;
      }
    }, () => {
      toastNew({langPackKey: 'Notifications.Restricted'});
    });
  };

  const NotificationRow = (props: Parameters<typeof Row>[0]) => {
    return (
      <Row
        {...props}
        fakeDisabled={!isGranted()}
        clickable={!isGranted() && onClick}
      />
    );
  };

  const NotificationCheckbox = (props: Parameters<typeof CheckboxFieldTsx>[0]) => {
    return (
      <CheckboxFieldTsx
        {...props}
        checked={isGranted() && props.checked}
      />
    );
  };

  return (
    <Section
      name="Notifications.Web"
      caption={isGranted() ? hasMultipleAccounts() && 'MultiAccount.ShowNotificationsFromCaption' : 'Notifications.Default'}
    >
      <NotificationRow>
        <Row.CheckboxFieldToggle>
          <NotificationCheckbox
            checked={appSettings.notifications.desktop}
            onChange={(value) => setAppSettings('notifications', 'desktop', value)}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('Notifications.Show')}</Row.Title>
      </NotificationRow>
      <NotificationRow>
        <Row.CheckboxFieldToggle>
          <NotificationCheckbox
            checked={appSettings.notifications.push}
            onChange={(value) => setAppSettings('notifications', 'push', value)}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('Notifications.Offline')}</Row.Title>
      </NotificationRow>
      <Show when={hasMultipleAccounts()}>
        <NotificationRow>
          <Row.CheckboxFieldToggle>
            <NotificationCheckbox
              checked={appSettings.notifyAllAccounts}
              onChange={(value) => setAppSettings('notifyAllAccounts', value)}
              toggle
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>{i18n('MultiAccount.AllAccounts')}</Row.Title>
        </NotificationRow>
      </Show>
      {!isGranted() && (
        <Button
          text="Notifications.Enable"
          class="btn-primary primary btn-transparent"
          icon="unmute"
          disabled={isGranted()}
          onClick={onClick}
        />
      )}
    </Section>
  );
};

const SoundSection = () => {
  const {uiNotificationsManager} = useHotReloadGuard();
  const [appSettings, setAppSettings] = useAppSettings();

  return (
    <Section
      name="Notifications.Sound.Section"
      caption="Notifications.Sound.Caption"
    >
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={appSettings.notifications.sound}
            onChange={(value) => {
              if(value && !appSettings.notifications.volume) {
                setAppSettings('notifications', 'volume', SETTINGS_INIT.notifications.volume);
              }

              setAppSettings('notifications', 'sound', value);
            }}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('Notifications.Sound')}</Row.Title>
      </Row>
      <RangeSettingSelector
        textLeft={i18n('Notifications.Sound.Volume')}
        textRight={(value) => '' + Math.floor(value * 100) + '%'}
        step={0.01}
        value={appSettings.notifications.volume}
        minValue={0}
        maxValue={1}
        onChange={(value) => {
          value = +value.toFixed(2);
          if(!value) {
            setAppSettings('notifications', 'sound', false);
          }

          setAppSettings('notifications', 'volume', value);
        }}
        onMouseUp={() => {
          uiNotificationsManager.testSound(appSettings.notifications.volume);
        }}
      />
    </Section>
  );
};

const SoundEffectsSection = () => {
  const [appSettings, setAppSettings] = useAppSettings();

  return (
    <Section name="Notifications.Sound.Effects">
      <Row>
        <Row.CheckboxFieldToggle>
          <CheckboxFieldTsx
            checked={appSettings.notifications.sentMessageSound}
            onChange={(value) => setAppSettings('notifications', 'sentMessageSound', value)}
            toggle
          />
        </Row.CheckboxFieldToggle>
        <Row.Title>{i18n('Notifications.Sound.Sent')}</Row.Title>
      </Row>
    </Section>
  );
};

const ResetSection = (props: {reset: ResetState}) => {
  const [tab] = useSuperTab<typeof AppNotificationsTab>();

  const onClick = async() => {
    const {managers} = tab;
    try {
      await confirmationPopup({
        titleLangKey: 'ResetNotificationsAlertTitle',
        descriptionLangKey: 'ResetNotificationsAlert',
        button: {
          langKey: 'Reset',
          isDanger: true
        }
      });
    } catch(err) {
      return;
    }

    const discardUnsaved = () => props.reset.discards.forEach((discard) => discard());
    discardUnsaved();
    props.reset.pending = true;
    try {
      await managers.appNotificationsManager.resetNotifySettings();
    } catch(err) {
      toastNew({langPackKey: 'Error.AnError'});
      return;
    } finally {
      props.reset.pending = false;
      discardUnsaved();
    }

    toastNew({langPackKey: 'ResetNotificationsText'});
  };

  return (
    <Section caption="UndoAllCustom">
      <Button
        class="btn-primary btn-transparent danger"
        icon="delete"
        text="ResetAllNotifications"
        onClick={onClick}
      />
    </Section>
  );
};

const Notifications = () => {
  const reset: ResetState = {discards: new Set(), pending: false};

  return (
    <>
      <NotificationsSection />
      <SoundSection />
      <SoundEffectsSection />
      <NotifySection
        name="NotificationsPrivateChats"
        typeText="NotificationsForPrivateChats"
        inputKey="inputNotifyUsers"
        reset={reset}
      />
      <NotifySection
        name="NotificationsGroups"
        typeText="NotificationsForGroups"
        inputKey="inputNotifyChats"
        reset={reset}
      />
      <NotifySection
        name="NotificationsChannels"
        typeText="NotificationsForChannels"
        inputKey="inputNotifyBroadcasts"
        reset={reset}
      />
      <StoriesNotifySection reset={reset} />
      <ReactionsNotifySection reset={reset} />
      <OtherSection reset={reset} />
      <ResetSection reset={reset} />
    </>
  );
}

export default Notifications;
