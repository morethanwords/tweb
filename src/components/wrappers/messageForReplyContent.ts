import type {MyDraftMessage} from '@appManagers/appDraftsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import type {DraftMessage, Message} from '@layer';
import getRichMessagePreview from '@components/wrappers/richMessagePreview';
import {flattenRichMessageContent} from '@lib/richMessage';

export default function getMessageForReplyContent(
  message: MyMessage | MyDraftMessage,
  explicitText?: string,
  fullHistoryRich = false
) {
  let text = explicitText ?? (message as Message.message).message;
  let entities = (message as Message.message).totalEntities ??
    (message as DraftMessage.draftMessage).entities;

  const richMessage = (message as Message.message | DraftMessage.draftMessage).rich_message;
  const isRichPreview = explicitText === undefined && !!richMessage;
  if(isRichPreview) {
    // The history must include all actual rich text (including nested
    // blocks and table cells), not the notification's 150-character excerpt.
    const full = fullHistoryRich ? flattenRichMessageContent(richMessage) : undefined;
    const preview = full?.text ? full : getRichMessagePreview(richMessage, fullHistoryRich ? Infinity : undefined);
    text = preview.text;
    entities = preview.entities;
  }

  return {text, entities, isRichPreview};
}
