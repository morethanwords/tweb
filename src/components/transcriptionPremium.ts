/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import anchorCallback from '@helpers/dom/anchorCallback';
import {hideToast, toastNew} from '@components/toast';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export function createTranscriptionPremiumLink() {
  return anchorCallback(() => {
    hideToast();
    hotReloadGuard.showPremiumPopup({feature: 'voice_to_text'});
  });
}

export function showTranscriptionPremiumToast() {
  toastNew({
    langPackKey: 'AudioAndVideoTranscription.PremiumAlert',
    langPackArguments: [createTranscriptionPremiumLink()]
  });
}
