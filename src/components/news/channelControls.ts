import type {Chat} from '@layer';
import type {AppManagers} from '@lib/managers';
import type ListenerSetter from '@helpers/listenerSetter';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {i18n, LangPackKey} from '@lib/langPack';
import Icon from '@components/icon';
import toastError from '@components/toastError';
import {hideToast, makeUndoToastContent, toast} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import liteMode from '@helpers/liteMode';
import Modes from '@config/modes';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import joinChat from '@components/chat/joinChat';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import isArchivedDialog from '@appManagers/utils/dialogs/isArchivedDialog';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {newspaperMenuIcon} from '@components/news/newspaperIcon';
import {isChannelInNews} from '@components/news/membership';
import styles from '@components/news/channelControls.module.scss';

const OUT_DURATION = 120;
const IN_DURATION = 200;
const LEAVE_DELAY = 5000;

const isInChats = (channel: Chat.channel | undefined) => !!channel && !channel.pFlags.left && !isChannelInNews(channel);

export default class NewsChannelControls {
  public readonly buttons: HTMLElement[];
  private addButton: HTMLButtonElement;
  private newsButton: HTMLButtonElement;
  private chatsButton: HTMLButtonElement;
  private bell: HTMLElement;
  private bellState: HTMLElement;
  private muted: boolean;
  private moving = false;
  /** Undo or Add to News can cancel a pending leave. Once sent, Add to News must wait and rejoin. */
  private leaving = new Map<PeerId, {waits: boolean, sent?: Promise<unknown>}>();
  private animateNext = false;
  private swapVersion = 0;

  constructor(private options: {
    getPeerId: () => PeerId,
    managers: AppManagers,
    listenerSetter: ListenerSetter,
    makeButton: (content: HTMLElement, filled?: boolean) => HTMLButtonElement,
    onChange: () => void
  }) {
    this.bell = Icon('mute', styles.icon);
    this.bellState = document.createElement('span');
    this.bellState.classList.add('sr-only');
    this.addButton = options.makeButton(this.content(Icon('add', styles.icon), this.label('News.AddToNews')), true);
    this.newsButton = options.makeButton(this.content(this.label('News.AddedToNews'), Icon('down', styles.chevron)));
    this.chatsButton = options.makeButton(this.content(
      this.bell,
      this.label('News.AddedToChats'),
      this.bellState,
      Icon('down', styles.chevron)
    ));
    this.buttons = [this.addButton, this.newsButton, this.chatsButton];
    this.update(undefined);

    attachClickEvent(this.addButton, () => this.addToNews(), {listenerSetter: options.listenerSetter});

    this.attachMenu(this.newsButton, (peerId) => [{
      icon: 'message_add',
      text: 'News.AddToChats',
      onClick: () => this.addToChats(peerId())
    }, {
      iconElement: newspaperMenuIcon(true),
      text: 'News.RemoveFromNews',
      danger: true,
      onClick: () => this.removeFromNews(peerId())
    }]);

    this.attachMenu(this.chatsButton, (peerId) => [{
      icon: 'unmute',
      text: 'News.Notify',
      onClick: () => this.notify(peerId(), true),
      verify: () => this.muted
    }, {
      icon: 'mute',
      text: 'News.DoNotNotify',
      onClick: () => this.notify(peerId(), false),
      verify: () => !this.muted
    }, {
      icon: 'archive',
      text: 'Archive',
      onClick: () => this.archive(peerId(), true),
      verify: async() => !(await this.isArchived(peerId()))
    }, {
      icon: 'unarchive',
      text: 'Unarchive',
      onClick: () => this.archive(peerId(), false),
      verify: () => this.isArchived(peerId())
    }, {
      icon: 'message_crossed',
      text: 'News.RemoveFromChats',
      danger: true,
      onClick: () => this.removeFromChats(peerId())
    }]);
  }

  public get shown() {
    return this.buttons.some((button) => !button.classList.contains('hide'));
  }

  public update(channel: Chat.channel | undefined, muted?: boolean) {
    const peerId = this.options.getPeerId();
    const shown = !channel ? undefined :
      this.leaving.has(peerId) ? this.addButton :
      isInChats(channel) ? this.chatsButton :
      isChannelInNews(channel) ? this.newsButton :
      this.addButton;
    this.show(shown, this.animateNext);
    this.animateNext = false;
    if(muted !== undefined) {
      this.setMuted(muted);
    }
  }

  private show(shown: HTMLElement | undefined, animate: boolean) {
    const version = ++this.swapVersion;
    const current = this.buttons.find((button) => !button.classList.contains('hide'));
    const place = () => {
      const hadFocus = Modes.a11y && !!current && current.ownerDocument.activeElement === current;
      this.buttons.forEach((button) => {
        button.getAnimations().forEach((animation) => animation.cancel());
        button.classList.toggle('hide', button !== shown);
      });
      if(hadFocus && shown) shown.focus();
    };

    if(current === shown) {
      current?.getAnimations().forEach((animation) => animation.cancel());
      return;
    }

    if(!animate || !current || !shown || !current.isConnected || !liteMode.isAvailable('animations')) {
      place();
      return;
    }

    current.animate(FADE_OUT_KEYFRAMES, {duration: OUT_DURATION, easing: 'ease-in', fill: 'forwards'})
    .finished.then(() => {
      if(version !== this.swapVersion) return;
      place();
      shown.animate(CROSS_FADE_KEYFRAMES, {duration: IN_DURATION, easing: 'ease-out'});
    }, () => {});
  }

  public setMuted(muted: boolean) {
    if(this.muted === muted) {
      return;
    }

    this.muted = muted;
    const bell = Icon(muted ? 'mute' : 'unmute', styles.icon);
    this.bell.replaceWith(bell);
    this.bell = bell;
    this.bellState.replaceChildren(i18n(muted ? 'NotificationsMuted' : 'NotificationsUnmuted'));
  }

  private content(...parts: HTMLElement[]) {
    const content = document.createElement('span');
    content.classList.add(styles.content);
    content.append(...parts);
    return content;
  }

  private label(key: LangPackKey) {
    const label = i18n(key);
    label.classList.add(styles.label, 'text-bold');
    return label;
  }

  // Menu actions belong to the peer that opened the menu, even if the composer has switched chats.
  private attachMenu(button: HTMLElement, buttons: (peerId: () => PeerId) => ButtonMenuItemOptionsVerifiable[]) {
    let peerId: PeerId;
    ButtonMenuToggle({
      container: button,
      direction: 'top-left',
      floatingDirection: 'top-center',
      buttons: buttons(() => peerId),
      listenerSetter: this.options.listenerSetter,
      onOpenBefore: () => peerId = this.options.getPeerId(),
      canOpen: () => this.options.getPeerId() === peerId && button.isConnected && !button.classList.contains('hide') && !this.moving &&
        !isSessionLeaving(getManagersSession(this.options.managers))
    });
  }

  private async move(make: () => Promise<unknown>) {
    if(this.moving) {
      return;
    }

    this.moving = true;
    try {
      await make();
    } finally {
      this.moving = false;
    }
  }

  private async said(key: LangPackKey, peerId?: PeerId, undo?: {onUndo: () => void, onClose: () => void}) {
    const session = getManagersSession(this.options.managers);
    const text = i18n(key, peerId ? [await wrapPeerTitle({peerId})] : undefined);
    if(isSessionLeaving(session)) {
      undo?.onClose();
      return;
    }

    if(!undo) {
      toast(text);
      return;
    }

    let undone = false;
    const content = makeUndoToastContent(text, () => {
      undone = true;
      undo.onUndo();
      hideToast();
    });
    toast(content, () => undone || undo.onClose(), LEAVE_DELAY);
  }

  private addToNews() {
    return this.move(async() => {
      const peerId = this.options.getPeerId();
      const leaving = this.leaving.get(peerId);
      if(leaving && !leaving.waits) {
        await leaving.sent;
      } else if(leaving) {
        leaving.waits = false;
        this.leaving.delete(peerId);
        this.animateNext = true;
        await this.options.managers.appChatsManager.editChannelNews(peerId.toChatId(), true).then(
          () => this.said('Channel.Toast.AddedToNews', peerId),
          (err: ApiError) => this.failed(err)
        );
        this.options.onChange();
        return;
      }

      let joined: Awaited<ReturnType<typeof joinChat>>;
      try {
        joined = await joinChat({peerId, managers: this.options.managers, forNews: true});
      } catch(err) {
        this.failed(err as ApiError);
        return;
      }

      this.animateNext = true;
      this.options.onChange();
      if(joined === 'joined') this.said('Channel.Toast.AddedToNews', peerId);
    });
  }

  private removeFromNews(peerId: PeerId) {
    return this.move(async() => {
      const {appChatsManager} = this.options.managers;
      const chatId = peerId.toChatId();
      await appChatsManager.removeChannelFromNews(chatId).then(async() => {
        const channel = await appChatsManager.getChat(chatId) as Chat.channel;
        if(!isInChats(channel)) this.said('Channel.Toast.RemovedFromNews', peerId);
      }, (err: ApiError) => this.failed(err));
      this.options.onChange();
    });
  }

  private addToChats(peerId: PeerId) {
    return this.move(async() => {
      const {managers} = this.options;
      // The channel update can reach the controls before the request resolves.
      this.animateNext = true;
      try {
        const channel = await managers.appChatsManager.getChat(peerId.toChatId()) as Chat.channel;
        const joined = isChannelInNews(channel) ?
          await managers.appChatsManager.editChannelNews(peerId.toChatId(), false).then(() => true) :
          await joinChat({peerId, managers}) === 'joined';
        if(joined) {
          await managers.appMessagesManager.togglePeerMute({peerId, mute: true});
          this.said('Channel.Toast.AddedToChats', peerId);
        }
      } catch(err) {
        this.failed(err as ApiError);
      }

      this.options.onChange();
    });
  }

  private failed(err: ApiError) {
    toastError(err, 'news: the channel was not moved', this.options.managers);
  }

  private removeFromChats(peerId: PeerId) {
    const {managers} = this.options;
    const leaving: {waits: boolean, sent?: Promise<unknown>} = {waits: true};
    this.leaving.set(peerId, leaving);
    this.animateNext = true;
    // Let the menu restore focus to the old button before replacing it.
    queueMicrotask(() => this.options.onChange());
    const detach = attachClickEvent(this.addButton.ownerDocument.defaultView, (e) => {
      if(
        this.leaving.get(peerId) === leaving && leaving.waits && this.options.getPeerId() === peerId &&
        this.addButton.contains(e.target as Node)
      ) {
        this.addToNews();
      }
    }, {capture: true});
    this.said('Channel.Toast.RemovedFromChats', peerId, {
      onUndo: () => {
        detach();
        if(!leaving.waits) return;
        leaving.waits = false;
        if(this.leaving.get(peerId) !== leaving) return;
        this.leaving.delete(peerId);
        this.animateNext = this.options.getPeerId() === peerId;
        this.options.onChange();
      },
      onClose: () => {
        detach();
        if(!leaving.waits) return;
        leaving.waits = false;
        leaving.sent = managers.appChatsManager.leaveChannelFromChats(peerId.toChatId()).catch((err: ApiError) => this.failed(err)).finally(() => {
          if(this.leaving.get(peerId) === leaving) this.leaving.delete(peerId);
          this.options.onChange();
        });
      }
    });
  }

  private notify(peerId: PeerId, notify: boolean) {
    return this.options.managers.appMessagesManager.togglePeerMute({peerId, mute: !notify}).then(
      () => this.said(notify ? 'Channel.Toast.NotificationsOn' : 'Channel.Toast.NotificationsOff'),
      (err: ApiError) => this.failed(err)
    );
  }

  private async isArchived(peerId: PeerId) {
    return isArchivedDialog(await this.options.managers.appMessagesManager.getDialogOnly(peerId));
  }

  private archive(peerId: PeerId, archived: boolean) {
    return this.options.managers.appMessagesManager.editPeerFolders(
      [peerId],
      archived ? FOLDER_ID_ARCHIVE : FOLDER_ID_ALL
    ).then(
      () => this.said(archived ? 'Channel.Toast.Archived' : 'Channel.Toast.Unarchived', peerId),
      (err: ApiError) => this.failed(err)
    );
  }
}
