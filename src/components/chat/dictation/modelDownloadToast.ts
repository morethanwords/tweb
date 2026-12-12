/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {toastNew} from '@components/toast';
import {getDictationLanguageName} from '@components/chat/dictation/languageNames';

export function toastModelDownloadFailed(tag: string, name = getDictationLanguageName(tag)) {
  toastNew({langPackKey: 'Dictation.DownloadFailed', langPackArguments: [name]});
}
