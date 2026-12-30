import {createMemo, For, Show} from 'solid-js';
import {AvatarNewTsx} from '@components/avatarNew';
import Button from '@components/buttonTsx';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import Row from '@components/rowTsx';
import Section from '@components/section';
import confirmationPopup from '@components/confirmationPopup';
import showMutePopup from '@components/popups/mute';
import showPickUserPopup from '@components/popups/pickUser';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppNotificationExceptionsTab, AppNotificationExceptionsTabPayload} from '@components/solidJsTabs/tabs';
import type {IsPeerType} from '@appManagers/appPeersManager';
import {i18n} from '@lib/langPack';
import {formatDate} from '@helpers/date';
import {makeDateFromTimestamp} from '@helpers/date/makeDateFromTimestamp';
import tsNow from '@helpers/tsNow';
import {oneYearInSeconds} from '@lib/constants';

const PEER_TYPES: {[key in AppNotificationExceptionsTabPayload['inputKey']]: IsPeerType[]} = {
  inputNotifyUsers: ['isUser'],
  inputNotifyChats: ['isAnyGroup'],
  inputNotifyBroadcasts: ['isBroadcast']
};

const NotificationExceptions = () => {
  const [tab] = useSuperTab<typeof AppNotificationExceptionsTab>();
  const {inputKey, exceptions} = tab.payload;
  const {managers} = tab;

  const peerIds = createMemo(() => (exceptions() || []).map(({peerId}) => peerId));
  const mutedUntil = createMemo(() => new Map(
    (exceptions() || []).map(({peerId, mutedUntil}) => [peerId, mutedUntil])
  ));

  const resetPeers = (peerIds: PeerId[]) => {
    managers.appNotificationsManager.resetPeersNotifySettings(peerIds);
  };

  const addException = () => {
    showPickUserPopup({
      managers,
      titleLangKey: 'NotificationsAddAnException',
      placeholder: 'Search',
      filterPeerTypeBy: PEER_TYPES[inputKey],
      exceptSelf: true,
      excludeMonoforums: true,
      excludePeerIds: new Set(peerIds()),
      onSelect: ([{peerId}]) => showMutePopup(peerId, undefined, undefined, {addingException: true, managers})
    });
  };

  const deleteAll = async() => {
    try {
      await confirmationPopup({
        titleLangKey: 'NotificationsDeleteAllExceptionTitle',
        descriptionLangKey: 'NotificationsDeleteAllExceptionAlert',
        button: {
          langKey: 'Delete',
          isDanger: true
        }
      });
    } catch(err) {
      return;
    }

    resetPeers(peerIds());
  };

  const ExceptionRow = (props: {peerId: PeerId}) => {
    const until = () => mutedUntil().get(props.peerId) || 0;
    const muted = () => !!until();
    // * a mute for good is a date years ahead; Android too names no date beyond a year
    const isForever = () => until() - tsNow(true) > oneYearInSeconds;

    return (
      <Row
        contextMenu={{
          buttons: [{
            icon: 'mute',
            text: 'ChatList.Context.Mute',
            onClick: () => showMutePopup(props.peerId),
            verify: () => !muted()
          }, {
            icon: 'unmute',
            text: 'ChatList.Context.Unmute',
            onClick: () => managers.appMessagesManager.togglePeerMute({peerId: props.peerId, mute: false}),
            verify: muted
          }, {
            icon: 'delete',
            className: 'danger',
            text: 'Remove',
            onClick: () => resetPeers([props.peerId])
          }]
        }}
      >
        <Row.Media size="abitbigger">
          <AvatarNewTsx peerId={props.peerId} size={42} isDialog />
        </Row.Media>
        <Row.Title>
          <PeerTitleTsx peerId={props.peerId} withIcons />
        </Row.Title>
        <Row.Subtitle>
          {muted() && !isForever() ?
            i18n('NotificationsOffUntil', [formatDate(makeDateFromTimestamp(until()), {withTime: true, shortMonth: true})]) :
            i18n(muted() ? 'NotificationsMuted' : 'NotificationsUnmuted')}
        </Row.Subtitle>
      </Row>
    );
  };

  return (
    <>
      <Section>
        <Button
          class="btn-primary btn-transparent primary"
          icon="add"
          text="NotificationsAddAnException"
          onClick={addException}
        />
      </Section>
      <Show when={peerIds().length}>
        <Section name="NotificationsExceptions">
          <For each={peerIds()}>{(peerId) => <ExceptionRow peerId={peerId} />}</For>
        </Section>
        <Section>
          <Button
            class="btn-primary btn-transparent danger"
            icon="delete"
            text="NotificationsDeleteAllException"
            onClick={deleteAll}
          />
        </Section>
      </Show>
    </>
  );
};

export default NotificationExceptions;
