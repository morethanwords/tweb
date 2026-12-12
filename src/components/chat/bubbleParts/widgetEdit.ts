import type {Message, MessageMedia} from '@layer';
import bytesCmp from '@helpers/bytes/bytesCmp';
import deepEqual from '@helpers/object/deepEqual';
import {getSolidMessageBodyStructure} from '@components/chat/bubbleParts/solidMessageShell';

/** How the bubble of an HTML widget's message takes an edit (`updateLocalOnEdit`): new state reaches the running widget (`data`), new HTML restarts it on the same storage (`source`), an edit says so in the time (`dated`), the caption's text goes with the caption's body. Anything else (the sent message's id, the shell as a message body sees it, the widget's size or flags) has the bubble made anew: `false` */
export default function createWidgetEditHandler(message: Message.message, on: {
  data: (media: MessageMedia.messageMediaWidget) => void,
  source: (media: MessageMedia.messageMediaWidget) => void,
  dated: (edited: Message.message) => void
}) {
  let shown = message;
  let shownShell = getSolidMessageBodyStructure(message);
  let shownPayload = (message.media as MessageMedia.messageMediaWidget).payload;
  return (edited: Message.message): void | false => {
    const media = edited.media;
    if(edited.mid !== message.mid || media?._ !== 'messageMediaWidget') return false;
    const shell = getSolidMessageBodyStructure(edited);
    if(!deepEqual(shell, shownShell)) return false;

    const dated = edited.edit_date !== shown.edit_date || !edited.pFlags.edit_hide !== !shown.pFlags.edit_hide;
    shown = edited;
    shownShell = shell;
    on.data(media);
    if(!bytesCmp(media.payload, shownPayload)) {
      shownPayload = media.payload;
      on.source(media);
    }

    if(dated) on.dated(edited);
  };
}

/** The same before its widget runs (code or HTML loading, or failed): nothing is taken in place then, so any change, or the sent message's id, has the bubble made anew (`false`: the load starts again) */
export function createPendingWidgetEditHandler(message: Message.message) {
  const media = message.media as MessageMedia.messageMediaWidget;
  const shell = getSolidMessageBodyStructure(message);
  return (edited: Message.message): void | false => {
    const editedMedia = edited.media;
    if(
      edited.mid !== message.mid ||
      editedMedia?._ !== 'messageMediaWidget' ||
      !bytesCmp(editedMedia.payload, media.payload) ||
      editedMedia.chat_data !== media.chat_data ||
      editedMedia.public_data !== media.public_data ||
      edited.message !== message.message ||
      !deepEqual(edited.entities, message.entities) ||
      edited.edit_date !== message.edit_date ||
      !edited.pFlags.edit_hide !== !message.pFlags.edit_hide ||
      !deepEqual(getSolidMessageBodyStructure(edited), shell)
    ) {
      return false;
    }
  };
}
