import {WebPage} from '@layer';
import {UNSAFE_ANCHOR_LINK_TYPES} from '@helpers/addAnchorListener';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';

/** `fromId` travels on the anchor: a surface like the pinned bar has no bubble for the handler to climb to. */
export default function getWebPageActionOnClick(
  webPage: WebPage,
  allowedTypes: WebPage.webPage['type'][],
  fromId?: PeerId
): ((e: Event) => void) | undefined {
  if(webPage._ !== 'webPage' || !allowedTypes.includes(webPage.type)) {
    return;
  }

  const wrapped = wrapUrl(webPage.url);
  const onclick = wrapped.onclick;
  if(!onclick || UNSAFE_ANCHOR_LINK_TYPES.has(onclick)) {
    return;
  }

  return (e) => {
    const anchor = document.createElement('a');
    anchor.href = wrapped.url;
    anchor.setAttribute('safe', '1');
    if(fromId) anchor.dataset.fromId = '' + fromId;
    (window as any)[onclick](anchor, e);
  };
}
