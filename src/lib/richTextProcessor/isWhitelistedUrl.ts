import {untrack} from 'solid-js';
import type {MessageMedia} from '@layer';
import {appState} from '@stores/appState';
import {matchUrlHost} from '@lib/richTextProcessor/matchTelegramUrlHost';

/** A host listed itself only: a subdomain of a listed host is not covered. */
export default function isWhitelistedUrl(url: string, domains: string[]) {
  if(!domains?.length) {
    return false;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch(err) {
    return false;
  }

  return matchUrlHost(parsedUrl, domains)?.subdomain === '';
}

export function isMaskedUrlTrusted(url: string) {
  return untrack(() => isWhitelistedUrl(url, appState.appConfig?.whitelisted_domains));
}

export function isWebPageUrlMasked(media: MessageMedia.messageMediaWebPage, url: string) {
  return !media.pFlags?.safe && !isMaskedUrlTrusted(url);
}
