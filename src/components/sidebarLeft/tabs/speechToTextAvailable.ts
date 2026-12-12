/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createSignal, onCleanup} from 'solid-js';
import noop from '@helpers/noop';
import {whenTinyAsrCatalogReady} from '@lib/dictation/tinyasr';
import {isOnDeviceSpeechAvailable, onSpeechToTextAvailabilityChange} from '@lib/dictation/speechAvailability';

export default function useSpeechToTextAvailable() {
  const [available, setAvailable] = createSignal(isOnDeviceSpeechAvailable());
  const update = () => setAvailable(isOnDeviceSpeechAvailable());
  onCleanup(onSpeechToTextAvailabilityChange(update));
  whenTinyAsrCatalogReady().then(update, noop);
  return available;
}
