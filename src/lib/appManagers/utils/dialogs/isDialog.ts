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

// The forum list passes CAN_HIDE_TOPIC as skipMigrated. Hidden topics stay visible where hiding is unavailable.
export function isTopicSkipped(topic: ForumTopic, skipMigrated: boolean) {
  return !!(skipMigrated && topic.pFlags.hidden);
}
