/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Document, Message} from '@layer';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';

export type TranscriptionFailure = {
  reason: 'no-speech' | 'language' | 'too-long' | 'failed',
  language?: string,
  languageName?: string,
  settings?: number
};

let settingsVersion = 0;

export function noteTranscriptionSettingsChange() {
  ++settingsVersion;
}

export function getTranscriptionSettingsVersion() {
  return settingsVersion;
}

export function canRetryTranscription(failure?: TranscriptionFailure) {
  return failure?.reason === 'failed' || (failure?.reason === 'language' && failure.settings !== settingsVersion);
}

export type ModelDownloadProgress = {loaded: number, total: number};
export type ModelDownloadProgressCallback = (loaded: number, total: number) => void;

export type LocalTranscriptionProgress = {
  download?: ModelDownloadProgress,
  failure?: TranscriptionFailure,
  cancelled?: boolean,
  /** Only a rendering of the same audio, and of the same ephemeral message standing in for the original (or of none), takes it. */
  source?: TranscriptionIdentity
};

export type TranscriptionIdentity = {documentId: DocId | undefined, ephemeralId: number | undefined};

export function getTranscribedDocument(message: Message.message) {
  const media = getMediaFromMessage(message, true);
  return media?._ === 'document' ? media as Document.document : undefined;
}

export function getTranscriptionIdentity(message: Message.message): TranscriptionIdentity {
  return {
    documentId: getTranscribedDocument(message)?.id,
    ephemeralId: isAnchoredEphemeralMessage(message) ? message.ephemeral_id : undefined
  };
}

/** A scheduled message shares its id with a history message: what this device makes of a scheduled one is marked `scheduled` and said of scheduled messages only. Other audio under the id (an edit), or an ephemeral message standing in for the original, is another message. */
export function isTranscriptionUpdateFor(
  update: {peerId: PeerId, mid: number, scheduled?: boolean, source?: TranscriptionIdentity},
  message: Pick<Message.message, 'peerId' | 'mid' | 'pFlags'> & Partial<Message.message>
) {
  if(
    update.peerId !== message.peerId ||
    update.mid !== message.mid ||
    !!update.scheduled !== !!message.pFlags?.is_scheduled
  ) {
    return false;
  }

  if(!update.source) return true;
  const identity = getTranscriptionIdentity(message as Message.message);
  return update.source.documentId === identity.documentId && update.source.ephemeralId === identity.ephemeralId;
}

/** No text and nothing more coming is how a failure reads on the wire. */
export function getTranscriptionContent(
  update: {text: string, pending?: boolean} & Pick<LocalTranscriptionProgress, 'download' | 'failure'>
) {
  return {
    text: update.text,
    pending: !!update.pending,
    error: !update.text && !update.pending,
    failure: update.failure,
    download: update.download
  };
}
