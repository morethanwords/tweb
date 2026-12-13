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

/** The button going fades out, then the one coming fades in in its place. */
const OUT_DURATION = 120;
const IN_DURATION = 200;
/** How long a channel taken out of Chats waits to be left, while its toast offers Undo: the chat list's delete with undo. */
const LEAVE_DELAY = 5000;

/** A channel in Chats: joined, and not for News alone. */
const isInChats = (channel: Chat.channel | undefined) => !!channel && !channel.pFlags.left && !isChannelInNews(channel);

/**
 * The plate's centre for a channel of News, as the iOS client has it: one not joined is added to News — "Add to
 * News", joined for News alone (`in_news`) — after which "Added to News" opens a menu that adds it to Chats or takes it
 * out of News, leaving it. One in Chats shows "Added to Chats" with the bell of its notifications, and its menu
 * switches them, archives the chat or takes it out of Chats: leaves it, once its toast has gone without an Undo. Each
 * move is said in a toast. Which of them shows is the plate's to say (`update`); one taking the place of another on a
 * press here fades in its place.
 */
export default class NewsChannelControls {
  public readonly buttons: HTMLElement[];
  private addButton: HTMLButtonElement;
  private newsButton: HTMLButtonElement;
  private chatsButton: HTMLButtonElement;
  private bell: HTMLElement;
  /** what the bell says, for a screen reader: the bell itself is a picture */
  private bellState: HTMLElement;
  private muted: boolean;
  /** a move pressed here under way: no other is made meanwhile */
  private moving = false;
  /**
   * the channels taken out of Chats, each left once its toast goes: the plate shows them left meanwhile. A leave `waits`
   * while its toast is up, and Undo or Add to News keeps the channel then; once it is `sent`, Add to News joins it
   * again after it
   */
  private leaving = new Map<PeerId, {waits: boolean, sent?: Promise<unknown>}>();
  /** the next change of button is one a press here asked for, and fades */
  private animateNext = false;
  private swapVersion = 0;

  constructor(private options: {
    getPeerId: () => PeerId,
    managers: AppManagers,
    listenerSetter: ListenerSetter,
    makeButton: (content: HTMLElement, filled?: boolean) => HTMLButtonElement,
    /** what the channel is in has changed here: the plate is laid out again */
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

  /** Whether one of them stands in the plate's centre now. */
  public get shown() {
    return this.buttons.some((button) => !button.classList.contains('hide'));
  }

  /** Shows the one that stands for the channel as it is now; none for a chat that is not a channel of News. */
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

  // * One button in place of another: at once, or — on a press here — the one going fading out where it stands, then
  // * the one coming fading in in its place. A change meanwhile takes over
  private show(shown: HTMLElement | undefined, animate: boolean) {
    const version = ++this.swapVersion;
    const current = this.buttons.find((button) => !button.classList.contains('hide'));
    const place = () => {
      // * with the keyboard layer, the focus the one going had goes on to the one coming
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

  // * the bell of its notifications: struck through while they are off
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

  // * bold, as the plate's Join and Mute are: a menu's toggle as well, which the toggles' rule sets in the normal weight
  private label(key: LangPackKey) {
    const label = i18n(key);
    label.classList.add(styles.label, 'text-bold');
    return label;
  }

  // * a menu over the plate, from its middle
  // * A menu acts on the channel it was opened for (`peerId`), whichever is shown by then; one opened for a channel no
  // * longer shown, or whose button has gone meanwhile (hidden, or out of the page with its chat), or of an account the
  // * tab is leaving, does not open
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

  // * One move at a time from the plate: another pressed meanwhile is not made (the manager also makes a channel's moves
  // * one after another, whichever view asks)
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

  // * What was done, said as the iOS client says it: the channel's title where the toast names it. A toast that comes
  // * closes the one before, so a leave waiting in that one goes then. Nothing is said for an account the tab is leaving
  // * (its leave goes at once): the toast would stand over the next one's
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
      // * one whose leave is on its way is joined for News once the leave is made
      if(leaving && !leaving.waits) {
        await leaving.sent;
      } else if(leaving) {
        // * one whose leave waits on its toast (taken out of Chats) stays, in News alone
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
      // * not while a guard bot's check decides, nor where the refusal was told
      if(joined === 'joined') this.said('Channel.Toast.AddedToNews', peerId);
    });
  }

  // * out of News, the channel is left
  private removeFromNews(peerId: PeerId) {
    return this.move(async() => {
      // * not made where the channel could not be asked about: it says so, and can be pressed again. Nor where it was put
      // * into Chats meanwhile, on another device: it stays there, as the plate shows
      const {appChatsManager} = this.options.managers;
      const chatId = peerId.toChatId();
      await appChatsManager.removeChannelFromNews(chatId).then(async() => {
        const channel = await appChatsManager.getChat(chatId) as Chat.channel;
        if(!isInChats(channel)) this.said('Channel.Toast.RemovedFromNews', peerId);
      }, (err: ApiError) => this.failed(err));
      this.options.onChange();
    });
  }

  // * from News into Chats too, without notifications: News has its posts already. One not joined yet is joined
  private addToChats(peerId: PeerId) {
    return this.move(async() => {
      const {managers} = this.options;
      // * the channel changing comes back to the plate as an update of its own, before the end of this: it fades too
      this.animateNext = true;
      try {
        const channel = await managers.appChatsManager.getChat(peerId.toChatId()) as Chat.channel;
        // * not while a guard bot's check decides, nor where the refusal was told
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

  // * a move that could not be made says so, and can be pressed again
  private failed(err: ApiError) {
    toastError(err, 'news: the channel was not moved', this.options.managers);
  }

  // * Out of Chats, the channel is left — as the iOS client does, once its toast has gone without an Undo (the chat
  // * list's delete with undo): the plate shows it left at once, and Undo puts it back. Another taken out meanwhile
  // * closes the toast, and this one is left then
  private removeFromChats(peerId: PeerId) {
    const {managers} = this.options;
    const leaving: {waits: boolean, sent?: Promise<unknown>} = {waits: true};
    this.leaving.set(peerId, leaving);
    this.animateNext = true;
    // * after the menu it was picked from has closed, giving the focus back to its button: with the keyboard layer it
    // * goes on from there to the one coming
    queueMicrotask(() => this.options.onChange());
    // * Add to News pressed on it meanwhile keeps it (`addToNews`): heard before the toast, which closes on any press —
    // * the leave going then — and keeps a pointer's press from the button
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
      // * not where it was kept meanwhile; shown left till the leave is made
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
