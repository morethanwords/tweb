import type {MessageMedia, WebPage} from '@layer';

export default function isWebPageMediaSmall(webPage: WebPage.webPage, flags?: MessageMedia.messageMediaWebPage['pFlags']) {
  if(webPage.pFlags.has_large_media) {
    if(flags?.force_large_media) return false;
    if(flags?.force_small_media) return true;
  }

  return webPage.type === 'article' && !!webPage.photo && !webPage.document &&
    !!(webPage.title || webPage.description) && !webPage.cached_page && !webPage.embed_url &&
    !webPage.attributes?.length && webPage.site_name !== 'Twitter' && webPage.site_name !== 'Facebook';
}
