/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {appSettings} from '@stores/appSettings';
import createChangeListeners from '@helpers/createChangeListeners';
import {hasTinyAsrModels} from '@lib/dictation/tinyasr/catalog';
import {
  isTinyAsrCatalogKnown as isServerCatalogKnown,
  isTinyAsrCatalogPending as isServerCatalogPending,
  onTinyAsrCatalogChange,
  refreshTinyAsrCatalog
} from '@lib/dictation/tinyasr/serverCatalog';
import {isTinyAsrSupported} from '@lib/dictation/tinyasr';

export function isSpeechToTextAllowedBy(value: MTAppConfig['speech_to_text'], isPremium: boolean) {
  if(value === undefined || value === 'enabled') return true;
  if(value === 'premium') return isPremium;
  return false;
}

export function isSpeechToTextAllowed() {
  const appConfig = apiManagerProxy.getAppConfig();
  const value = appConfig instanceof Promise ? undefined : appConfig?.speech_to_text;
  return isSpeechToTextAllowedBy(value, !!rootScope.premium);
}

export function hasTinyAsrCatalog() {
  refreshTinyAsrCatalog();
  return hasTinyAsrModels();
}

export function isTinyAsrCatalogPending() {
  return isServerCatalogPending();
}

export function isTinyAsrCatalogKnown() {
  return isServerCatalogKnown();
}

export function isOnDeviceSpeechAvailable() {
  return isSpeechToTextAllowed() && hasTinyAsrCatalog() && isTinyAsrSupported();
}

export function canOnDeviceSpeechBeAvailable() {
  return isSpeechToTextAllowed() && isTinyAsrSupported();
}

type NetworkInformationLike = {type?: string, saveData?: boolean};
const getConnection = () => (navigator as Navigator & {connection?: NetworkInformationLike}).connection;

export function canAutoDownloadSpeechModels() {
  return !appSettings.autoDownloadNew?.pFlags?.disabled && getConnection()?.saveData !== true;
}

const WIFI_LIKE_TYPES = new Set([undefined, 'wifi', 'ethernet', 'unknown']);

export function isWifiLikeConnection() {
  const connection = getConnection();
  return !connection || WIFI_LIKE_TYPES.has(connection.type);
}

export function canAutoUpdateSpeechModels() {
  return canAutoDownloadSpeechModels() && isWifiLikeConnection();
}

const {subscribe, notify} = createChangeListeners();
let subscribers = 0;
let unlisten: () => void;

function listen() {
  const events = ['app_config', 'premium_toggle', 'account_switched'] as const;
  events.forEach((event) => rootScope.addEventListener(event, notify));
  const offCatalog = onTinyAsrCatalogChange(notify);
  return () => {
    events.forEach((event) => rootScope.removeEventListener(event, notify));
    offCatalog();
  };
}

export function onSpeechToTextAvailabilityChange(listener: () => void) {
  const unsubscribe = subscribe(listener);
  ++subscribers;
  unlisten ??= listen();
  let removed = false;
  return () => {
    if(removed) return;
    removed = true;
    unsubscribe();
    if(!--subscribers && unlisten) {
      unlisten();
      unlisten = undefined;
    }
  };
}
