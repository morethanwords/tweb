import type {HistoryResult} from '@appManagers/appMessagesManager';
import forEachReverse from '@helpers/array/forEachReverse';
import {isChatPhotoMessage} from '@appManagers/utils/messages/filterMessagesByInputFilter';

export default function filterChatPhotosMessages(value: HistoryResult) {
  forEachReverse(value.messages, (message, idx, arr) => {
    // * the message can be missing when its mid was resolved from a storage that doesn't have it
    if(!isChatPhotoMessage(message)) {
      arr.splice(idx, 1);
      if(value.count !== undefined) {
        --value.count;
      }
    }
  });
}
