/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import {toastNew} from '@components/toast';

export default function showMediaUploadingError(editor: ChatInputEditor) {
  if(!editor?.hasPendingRichMediaUploads()) return false;
  toastNew({langPackKey: 'RichMessage.Error.MediaUploading'});
  return true;
}
