import {ForumTopic} from '@appManagers/appMessagesManager';
import {isDialog, isForumTopic, isTopicSkipped} from '@appManagers/utils/dialogs/isDialog';
import {CAN_HIDE_TOPIC} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {AutonomousDialogListBase, BaseConstructorArgs} from '@components/autonomousDialogList/base';


type ConstructorArgs = BaseConstructorArgs & {
  peerId: PeerId;
};

export class AutonomousForumTopicList extends AutonomousDialogListBase<ForumTopic> {
  public peerId: PeerId;

  constructor({peerId, ...args}: ConstructorArgs) {
    super(args);

    this.peerId = peerId;

    this.skipMigrated = !!CAN_HIDE_TOPIC;

    this.placeholderOptions = {
      avatarSize: 0,
      marginVertical: 5,
      totalHeight: 64
    };

    this.listenerSetter.add(rootScope)('peer_typings', async({peerId, threadId, typings}) => {
      if(!threadId || this.peerId !== peerId) {
        return;
      }

      const dialog = await this.managers.dialogsStorage.getForumTopic(peerId, threadId);

      if(!dialog) return;

      if(typings.length) {
        this.setTyping(dialog);
      } else {
        this.unsetTyping(dialog);
      }
    });

    this.listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
      for(const [peerId, {topics}] of dialogs) {
        if(peerId !== this.peerId || !topics?.size) {
          continue;
        }

        topics.forEach((forumTopic) => {
          this.updateDialog(forumTopic);
        });
      }
    });

    this.listenerSetter.add(rootScope)('dialog_unread', ({dialog}) => {
      if(!isForumTopic(dialog) || dialog.peerId !== this.peerId) {
        return;
      }

      // * counted as any update of the topic: a row a page on its way builds from an older copy gets it (`commitPage`)
      this.updateDialog(dialog);
    });

    this.listenerSetter.add(rootScope)('dialog_notify_settings', (dialog) => {
      if(dialog.peerId !== this.peerId) {
        return;
      }

      if(isDialog(dialog)) {
        // * the forum's own: every topic's mute may follow it (is-muted)
        const managers = bindManagersToSession(this.managers);
        this.changeRows('mute', (id, dialogElement) => {
          this.paintUnreadFrom(managers.dialogsStorage.getForumTopic(this.peerId, id), dialogElement);
        });

        return;
      }

      this.updateDialog(dialog);
    });

    this.listenerSetter.add(rootScope)('dialog_drop', (dialog) => {
      if(!isForumTopic(dialog) || dialog.peerId !== this.peerId) {
        return;
      }

      this.dropDialog(this.getDialogKey(dialog));
    });

    this.listenerSetter.add(rootScope)('dialog_draft', ({dialog, drop}) => {
      if(!isForumTopic(dialog) || dialog.peerId !== this.peerId) {
        return;
      }

      this.onDraftChange(dialog, drop);
    });
  }

  public getDialogKey(dialog: ForumTopic) {
    return dialog.id;
  }

  public getDialogKeyFromElement(element: HTMLElement) {
    return +element.dataset.threadId;
  }

  public getDialogFromElement(element: HTMLElement) {
    return this.managers.dialogsStorage.getForumTopic(+element.dataset.peerId, +element.dataset.threadId);
  }

  protected getFilterId() {
    return this.peerId;
  }

  // * a hidden topic (General) is the page's while topics cannot be hidden, as the storage reads it
  protected isDialogOfList(dialog: ForumTopic) {
    return !isTopicSkipped(dialog, this.skipMigrated);
  }
}
