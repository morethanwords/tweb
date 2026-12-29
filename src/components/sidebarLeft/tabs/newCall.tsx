import {createSignal, For, onMount} from 'solid-js';
import {createStore} from 'solid-js/store';
import AppSelectPeers from '@components/appSelectPeers';
import ButtonCorner from '@components/buttonCorner';
import createInviteViaLinkRow from '@components/groupCall/inviteViaLinkRow';
import Button from '@components/buttonTsx';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import IS_CONFERENCE_CALL_SUPPORTED from '@environment/conferenceCallSupport';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import {ConferenceInviteRequest} from '@lib/appImManager';
import {i18n} from '@lib/langPack';
import noop from '@helpers/noop';
import {toastNew} from '@components/toast';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import showCallLinkPopup from '@components/call/callLinkPopup';
import styles from '@components/sidebarLeft/tabs/newCall.module.scss';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

function CallModeButtons(props: {
  video: boolean | undefined,
  onPick: (video: boolean) => void
}) {
  return (
    <div class={styles.modes}>
      <For each={[false, true]}>{(video) => (
        <Button.Icon
          noRipple
          icon={video ? 'videocamera' : 'phone'}
          class={props.video === video ? styles.picked : undefined}
          aria-label={i18n(video ? 'ConferenceCall.NewCall.VideoCallBack' : 'ConferenceCall.NewCall.CallBack').textContent}
          aria-pressed={props.video === video}
          tabIndex={0}
          // Native, not delegated: the selector cancels every click inside a
          // row to run its own toggle (appSelectPeers.ts:420), and a cancelled
          // event never reaches the document listener Solid delegates from.
          on:click={(e: MouseEvent) => {
            e.stopPropagation();
            props.onPick(video);
          }}
        />
      )}</For>
    </div>
  );
}

const NewCall = () => {
  const [tab] = useSuperTab();

  const [modes, setModes] = createStore<Record<string, boolean | undefined>>({});
  let lastPickedVideo = false;
  let selector: AppSelectPeers;

  const collect = (): ConferenceInviteRequest[] => {
    return selector.getSelected()
    .filter((key) => key.isPeerId())
    .map((key) => {
      const peerId = key.toPeerId();
      return {peerId, video: modes['' + peerId]};
    });
  };

  const confirm = () => {
    const invite = collect();
    tab.close();

    if(invite.length === 1) {
      const {peerId, video} = invite[0];
      hotReloadGuard.appImManager.callUser(peerId.toUserId(), video ? 'video' : 'voice').catch(noop);
      return;
    }

    hotReloadGuard.appImManager.createConference({invite, confirm: false}).catch(noop);
  };

  const [creatingLink, setCreatingLink] = createSignal(false);
  const createLink = async() => {
    if(creatingLink()) return;

    if(!IS_GROUP_CALL_SUPPORTED || !IS_CONFERENCE_CALL_SUPPORTED) {
      toastNew({langPackKey: 'ConferenceCall.Unsupported'});
      return;
    }

    setCreatingLink(true);
    try {
      const {call, link} = await tab.managers.appGroupCallsManager.createConferenceCallLink();
      tab.close();
      showCallLinkPopup({link, initial: true, callId: call.id, canManage: true});
    } catch(err) {
      setCreatingLink(false);
      console.error('create conference call link failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    }
  };

  onMount(() => {
    tab.container.classList.add('new-call-container');
    tab.scrollable.container.remove();

    const btnNext = ButtonCorner({icon: 'arrow_next', className: 'is-visible'});
    tab.content.append(btnNext);
    attachClickEvent(btnNext, confirm, {listenerSetter: tab.listenerSetter});

    selector = new AppSelectPeers({
      middleware: tab.middlewareHelper.get(),
      appendTo: tab.content,
      managers: tab.managers,
      peerType: ['contacts'],
      exceptSelf: true,
      multiSelect: true,
      design: 'square',
      checkboxSide: 'left',
      onChange: (_length, changes) => {
        for(const {key, add} of changes) {
          if(!key.isPeerId()) {
            continue;
          }

          const id = '' + key;
          if(!add) {
            setModes(id, undefined);
          } else if(modes[id] === undefined) {
            setModes(id, lastPickedVideo);
          }
        }
      },
      processElementAfter: (peerId, dialogElement) => {
        const pick = (withVideo: boolean) => {
          lastPickedVideo = withVideo;
          setModes('' + peerId, withVideo);
          if(!selector.selected.has(peerId)) {
            selector.add({key: peerId, scroll: false});
            selector.toggleElementCheckboxByKey(peerId, true);
          }
        };

        dialogElement.container.classList.add(styles.row);
        dialogElement.container.append(wrapSolidComponent(
          () => <CallModeButtons video={modes['' + peerId]} onPick={pick} />,
          tab.middlewareHelper.get()
        ));
      }
    });

    selector.section.content.prepend(createInviteViaLinkRow({
      middleware: tab.middlewareHelper.get(),
      onClick: () => void createLink(),
      busy: creatingLink
    }));
  });

  return <></>;
};

export default NewCall;
