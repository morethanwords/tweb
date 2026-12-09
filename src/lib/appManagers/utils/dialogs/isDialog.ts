import type {AnyDialog} from '@lib/storages/dialogs';
import type {MonoforumDialog} from '@lib/storages/monoforumDialogs';
import type {Dialog, ForumTopic, SavedDialog} from '@appManagers/appMessagesManager';

export function isForumTopic(dialog: AnyDialog | MonoforumDialog): dialog is ForumTopic {
  return dialog?._ === 'forumTopic';
}

export function isSavedDialog(dialog: AnyDialog | MonoforumDialog): dialog is SavedDialog {
  return dialog?._ === 'savedDialog';
}

export function isMonoforumDialog(dialog: AnyDialog | MonoforumDialog): dialog is MonoforumDialog {
  return dialog?._ === 'monoForumDialog';
}

export function isDialog(dialog: AnyDialog | MonoforumDialog): dialog is Dialog {
  return dialog?._ === 'dialog';
}

/**
 * Whether a forum's list leaves the topic out: a hidden one (General) is left out only where topics can be hidden
 * (`skipMigrated`, which a forum's list sets by `CAN_HIDE_TOPIC`)
 */
export function isTopicSkipped(topic: ForumTopic, skipMigrated: boolean) {
  return !!(skipMigrated && topic.pFlags.hidden);
}
