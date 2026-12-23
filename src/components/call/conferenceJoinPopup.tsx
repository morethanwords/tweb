import {createSignal, Show} from 'solid-js';
import CallLogo from '@components/call/callLogo';
import MediaHeader from '@components/mediaHeader';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {StackedAvatarsTsx} from '@components/stackedAvatars';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {FormatterArguments, i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import styles from '@components/call/conferenceJoinPopup.module.scss';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const MAX_NAMED_PARTICIPANTS = 3;

export type ConferenceJoinPopupOptions = {
  inviterPeerId?: PeerId,
  participantPeerIds: PeerId[],
  participantsCount?: number
};

export default async function showConferenceJoinPopup(options: ConferenceJoinPopupOptions): Promise<void> {
  const managers = bindManagersToSession(rootScope.managers);
  const {participantPeerIds} = options;
  const inviterPeerId = options.inviterPeerId === rootScope.myId ? undefined : options.inviterPeerId;

  const invitation = inviterPeerId ?
    i18n('ConferenceCall.Join.TextInviter', [await wrapPeerTitle({peerId: inviterPeerId, onlyFirstName: true})]) :
    i18n('ConferenceCall.Join.Text');
  const alreadyJoined = await composeAlreadyJoined(participantPeerIds, options.participantsCount);

  return new Promise<void>((resolve, reject) => {
    const [show, setShow] = createSignal(false);
    let confirmed = false;

    createPopup(() => (
      <PopupElement
        managers={managers}
        class={styles.popup}
        show={show()}
        closable
        old
        onClose={() => {
          if(!confirmed) reject();
        }}
      >
        <PopupElement.Header class={styles.header}>
          <PopupElement.CloseButton />
        </PopupElement.Header>
        <PopupElement.Body class="text-overflow-wrap">
          <MediaHeader marginTop>
            <CallLogo icon="phone_filled" />
            <MediaHeader.Title>{i18n('ConferenceCall.Join.Title')}</MediaHeader.Title>
            <MediaHeader.Subtitle color="secondary">{invitation}</MediaHeader.Subtitle>
          </MediaHeader>
          <Show when={alreadyJoined}>
            <div class={styles.separator} />
            <div class={styles.participants}>
              <StackedAvatarsTsx
                peerIds={participantPeerIds.slice(0, MAX_NAMED_PARTICIPANTS)}
                avatarSize={40}
              />
              {alreadyJoined}
            </div>
          </Show>
        </PopupElement.Body>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            callback={() => {
              confirmed = true;
              resolve();
              setShow(false);
            }}
          >
            {i18n('ConferenceCall.Join.Button')}
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    ));

    queueMicrotask(() => setShow(true));
  });
}

async function composeAlreadyJoined(peerIds: PeerId[], participantsCount = 0) {
  const known = peerIds.length;
  if(!known) {
    return;
  }

  const names = await Promise.all(
    peerIds.slice(0, MAX_NAMED_PARTICIPANTS).map((peerId) => wrapPeerTitle({peerId, onlyFirstName: true}))
  );

  let langPackKey: LangPackKey;
  let args: FormatterArguments;
  if(known <= MAX_NAMED_PARTICIPANTS) {
    langPackKey = ([
      'ConferenceCall.Join.AlreadyOne',
      'ConferenceCall.Join.AlreadyTwo',
      'ConferenceCall.Join.AlreadyThree'
    ] as LangPackKey[])[known - 1];
    args = names;
  } else {
    langPackKey = 'ConferenceCall.Join.AlreadyMany';
    args = [Math.max(known, participantsCount) - 2, names[0], names[1]];
  }

  return i18n(langPackKey, args);
}
