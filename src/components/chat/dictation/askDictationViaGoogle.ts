/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {AppManagers} from '@lib/managers';
import confirmationPopup from '@components/confirmationPopup';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * Whether the person lets what they say go to Google to be recognised: asked before it first would. Not asked for an
 * account session that is over or on its way out (`managers`: those of the composer that asks): it would stand over the
 * next account's screen.
 */
export default function askDictationViaGoogle(languageName: string, managers?: AppManagers) {
  if(managers && isSessionLeaving(getManagersSession(managers))) return Promise.resolve(false);
  return confirmationPopup({
    titleLangKey: 'Dictation.Google.Title',
    descriptionLangKey: 'Dictation.Google.Text',
    descriptionLangArgs: [languageName],
    button: {langKey: 'Continue'}
  }).then(() => true, () => false);
}
