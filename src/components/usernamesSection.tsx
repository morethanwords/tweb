import {createMemo, createSignal, For, onCleanup, Show} from 'solid-js';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import ListenerSetter from '@helpers/listenerSetter';
import noop from '@helpers/noop';
import {Chat, User, Username} from '@layer';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import confirmationPopup from '@components/confirmationPopup';
import Section from '@components/section';
import UsernameRow from '@components/usernameRow';
import type InputField from '@components/inputField';
import {createSortableList} from '@helpers/solid/createSortableList';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import Row from '@components/rowTsx';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import toastError from '@components/toastError';
import {toastNew} from '@components/toast';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import {isOwnUsername} from '@appManagers/utils/peers/getPeerEditableUsername';

const cloneUsernames = (usernames: Username[] = []) => usernames.map((username) => ({
  ...username,
  pFlags: {...username.pFlags}
}) as Username);

export default function UsernamesSection(props: {
  peerId: PeerId,
  peer: Chat.channel | User.user,
  usernameInputField: Pick<InputField, 'input'>
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const channelId = props.peerId.isUser() ? undefined : props.peerId.toChatId();
  const botId = (props.peer as User.user).pFlags.bot ? props.peerId.toUserId() : undefined;
  const [usernames, setUsernames] = createSignal(cloneUsernames(props.peer.usernames));
  const activeUsernames = createMemo(() => usernames().filter((username) => username.pFlags.active));
  // a bot has at most one Premium username; while it has none, one can be added
  const canAddBotUsername = createMemo(() => !!botId && !usernames().some((username) => username.pFlags.deletable));
  const listenerSetter = new ListenerSetter();
  let list!: HTMLDivElement;

  const takeFromPeer = async() => {
    const peer = await managers.appPeersManager.getPeer(props.peerId);
    setUsernames(cloneUsernames((peer as User.user).usernames));
  };

  // * already so, as changed on another device: no failure, as in TDLib
  const isRefusal = (err: ApiError) => err.type !== 'USERNAME_NOT_MODIFIED' && err.type !== 'CHAT_NOT_MODIFIED';

  const sayRefusal = (err: ApiError, logPrefix: string) => {
    if(isRefusal(err)) toastError(err, logPrefix, managers);
  };

  listenerSetter.add(rootScope)('peer_title_edit', ({peerId}) => {
    if(peerId === props.peerId) takeFromPeer();
  });

  const sortable = createSortableList({
    container: () => list,
    items: activeUsernames,
    getId: (username) => username.username,
    onReorder: (nextActiveUsernames) => {
      const inactiveUsernames = usernames().filter((username) => !username.pFlags.active);
      setUsernames([...nextActiveUsernames, ...inactiveUsernames]);
      managers.appUsernamesManager.reorderUsernames({
        peerId: props.peerId,
        order: nextActiveUsernames.map((username) => username.username)
      }).catch((err: ApiError) => {
        if(isRefusal(err)) takeFromPeer();
        sayRefusal(err, 'reorder usernames error');
      });
    }
  });

  onCleanup(() => listenerSetter.removeAll());

  const addBotUsername = async() => {
    if(!botId) return;
    const {default: showAddBotUsernamePopup} = await import('@components/popups/createBot/addBotUsername');
    showAddBotUsernamePopup({botId, managers, HotReloadGuard: SolidJSHotReloadGuardProvider});
  };

  const removeBotUsername = (username: Username) => {
    if(!botId) return;
    return managers.appUsernamesManager.changeBotUsername(botId, username.username, false).then((done) => {
      if(!done) toastNew({langPackKey: 'Error.AnError'});
    }, (err: ApiError) => {
      toastError(err, 'remove username error', managers);
    });
  };

  // a bot's Premium username is only removed; one whose owner's Premium ended can also be brought back by renewing it
  const onBotPremiumUsernameClick = async(username: Username) => {
    const removeButton = {
      langKey: 'Remove' as LangPackKey,
      isDanger: true,
      callback: () => removeBotUsername(username)
    };

    const expired = !!username.pFlags.expired;
    try {
      await confirmationPopup({
        titleLangKey: expired ? 'BotUsername.ExpiredTitle' : 'BotUsername.RemoveTitle',
        descriptionLangKey: expired ? 'BotUsername.ExpiredText' : 'BotUsername.RemoveText',
        // a handle keeps its '@' before it in a right-to-left sentence
        descriptionLangArgs: [wrapLeftToRight('@' + username.username)],
        button: removeButton,
        cancelButton: expired ? {langKey: 'BotUsername.RenewPremium', callback: () => hotReloadGuard.showPremiumPopup()} : undefined
      });
    } catch(err) {}
  };

  const onUsernameClick = async(username: Username) => {
    if(botId && username.pFlags.deletable) {
      return onBotPremiumUsernameClick(username);
    }

    if(username.pFlags.editable && !botId) {
      placeCaretAtEnd(props.usernameInputField.input, true, true);
      return;
    }

    // a bot's own username is shown or hidden like the Fragment ones, but not hidden while it is the only one shown
    // (tdesktop's UsernamesList: the server refuses it)
    if(botId && username.pFlags.editable && username.pFlags.active && !usernames().some((item) => {
      return item !== username && item.pFlags.active && !item.pFlags.expired;
    })) {
      return;
    }

    const active = !!username.pFlags.active;
    let titleLangKey: LangPackKey, descriptionLangKey: LangPackKey;
    if(active) {
      titleLangKey = 'UsernameDeactivateLink';
      descriptionLangKey = botId ?
        'UsernameDeactivateLinkBotMessage' :
        (channelId ? 'UsernameDeactivateLinkChannelMessage' : 'UsernameDeactivateLinkProfileMessage');
    } else {
      titleLangKey = 'UsernameActivateLink';
      descriptionLangKey = botId ?
        'UsernameActivateLinkBotMessage' :
        (channelId ? 'UsernameActivateLinkChannelMessage' : 'UsernameActivateLinkProfileMessage');
    }

    try {
      await confirmationPopup({
        titleLangKey,
        descriptionLangKey,
        button: {langKey: active ? 'Hide' : 'Show'}
      });
    } catch(err) {
      return;
    }

    managers.appUsernamesManager.toggleUsername({
      peerId: props.peerId,
      username: username.username,
      active: !active
    }).catch((err: ApiError) => {
      if(err.type === 'USERNAMES_ACTIVE_TOO_MUCH') {
        confirmationPopup({
          titleLangKey: 'UsernameActivateErrorTitle',
          descriptionLangKey: 'UsernameActivateErrorMessage',
          button: {langKey: 'OK', isCancel: true}
        }).catch(noop);
      } else {
        sayRefusal(err, 'turn username error');
      }
    });
  };

  const usernameSubtitle = (username: Username): LangPackKey => {
    const active = !!username.pFlags.active;
    if(username.pFlags.editable && !botId) return 'UsernameLinkEditable';
    if(username.pFlags.deletable && username.pFlags.expired) return 'BotUsername.ExpiredStatus';
    if(isOwnUsername(username)) {
      return active ? 'UsernameLinkBotUsername' : 'BotUsername.HiddenStatus';
    }

    return active ? 'UsernameLinkActive' : 'UsernameLinkInactive';
  };

  return (
    <Section
      classList={{hide: !usernames().length && !canAddBotUsername()}}
      name="UsernamesProfileHeader"
      caption={botId ?
        (usernames().length ? 'UsernamesBotHelp' : 'BotUsername.AddInfo') :
        (!props.peerId.isUser() ? 'UsernamesChannelHelp' : 'UsernamesProfileHelp')}
    >
      <div ref={list} class="usernames">
        <For each={usernames()}>{(username) => {
          const active = !!username.pFlags.active;
          const sortId = username.username;
          return (
            <UsernameRow
              ref={active ? sortable.itemRef(sortId) : undefined}
              active={active && !username.pFlags.expired}
              sortable
              sortingEnabled={active}
              dragging={sortable.draggingId() === sortId}
              sortHandlePointerDown={active ? sortable.dragHandleProps(sortId).onPointerDown : undefined}
              style={active ? sortable.itemStyle(sortId) : undefined}
              title={'@' + username.username}
              subtitle={i18n(usernameSubtitle(username))}
              clickable={() => onUsernameClick(username)}
            />
          );
        }}</For>
      </div>
      <Show when={canAddBotUsername()}>
        <Row clickable={addBotUsername}>
          <Row.Icon icon="add" />
          <Row.Title class="primary">{i18n('BotUsername.Add')}</Row.Title>
        </Row>
      </Show>
    </Section>
  );
}
