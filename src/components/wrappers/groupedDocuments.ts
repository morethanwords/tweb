import setInnerHTML from '@helpers/dom/setInnerHTML';
import {MediaSizeType} from '@helpers/mediaSizes';
import {Message} from '@layer';
import {AppManagers} from '@lib/managers';
import getMediaDurationFromMessage from '@appManagers/utils/messages/getMediaDurationFromMessage';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {MediaSearchContext} from '@components/appMediaPlaybackController';
import Chat from '@components/chat/chat';
import LazyLoadQueue from '@components/lazyLoadQueue';
import TranslatableMessage from '@components/translatableMessage';
import wrapDocument from '@components/wrappers/document';
import {updateDocumentAccessibleName} from '@components/chat/messageNavigation';
import Modes from '@config/modes';
import {getMessageRestrictionReason} from '@appManagers/utils/messages/isMessageRestricted';
import {Middleware} from '@helpers/middleware';

export default async function wrapGroupedDocuments({
  albumMustBeRenderedFull,
  middleware,
  message,
  bubble,
  messageDiv,
  chat,
  loadPromises,
  autoDownloadSize,
  lazyLoadQueue,
  searchContext,
  useSearch,
  sizeType,
  managers,
  fontWeight,
  fontSize,
  richTextFragment,
  richTextOptions,
  canTranscribeVoice,
  translatableParams,
  createMessageText,
  factCheckBox,
  isOut
}: {
  albumMustBeRenderedFull: boolean,
  middleware: Middleware,
  message: any,
  messageDiv: HTMLElement,
  bubble: HTMLElement,
  uploading?: boolean,
  chat: Chat,
  loadPromises?: Promise<any>[],
  autoDownloadSize?: number,
  lazyLoadQueue?: LazyLoadQueue,
  searchContext?: MediaSearchContext,
  useSearch?: boolean,
  sizeType?: MediaSizeType,
  managers?: AppManagers,
  fontWeight?: number,
  fontSize?: number,
  richTextFragment?: DocumentFragment | HTMLElement,
  richTextOptions?: Parameters<typeof wrapRichText>[1],
  canTranscribeVoice?: boolean,
  translatableParams: Parameters<typeof TranslatableMessage>[0],
  createMessageText?: (element: HTMLElement, message: Message.message) => void,
  factCheckBox?: HTMLElement,
  isOut?: boolean
}) {
  let nameContainer: HTMLElement | undefined;
  const {peerId} = message;
  const mids = albumMustBeRenderedFull && message.grouped_id ? await chat.getMidsByMid(message.peerId, message.mid) : [message.mid];

  const given = message;
  const promises = mids.map(async(mid, idx, arr) => {
    // News may supply a truncated or translated copy that isn't in the rendering chat's history.
    const message = (mid === given.mid ? given : chat.getMessageByPeer(peerId, mid)) as Message.message;
    const div = await wrapDocument({
      message,
      middleware,
      loadPromises,
      autoDownloadSize,
      lazyLoadQueue,
      searchContext,
      sizeType,
      managers,
      fontWeight,
      fontSize,
      canTranscribeVoice,
      isOut
    });

    if(Modes.a11y && mids.length > 1 && div.classList.contains('document') && !getMessageRestrictionReason(message)) {
      updateDocumentAccessibleName(div, message.message || '');
    }

    const container = document.createElement('div');
    container.classList.add('document-container');
    container.dataset.mid = '' + mid;
    container.dataset.peerId = '' + message.peerId;

    const wrapper = document.createElement('div');
    wrapper.classList.add('document-wrapper');

    const isFirst = idx === 0;
    const isLast = idx === (arr.length - 1);

    if(isFirst) container.classList.add('is-first');
    if(isLast) container.classList.add('is-last');

    let messageDiv: HTMLElement | undefined;
    if(message.message || (isLast && factCheckBox)) {
      messageDiv = document.createElement('div');
      messageDiv.classList.add('document-message');

      if(message.message) {
        if(createMessageText) {
          createMessageText(messageDiv, message);
        } else {
          let fragment = richTextFragment;
          if(!fragment) {
            if(translatableParams) {
              fragment = TranslatableMessage({
                ...translatableParams,
                message,
                richTextOptions: {
                  ...translatableParams.richTextOptions,
                  maxMediaTimestamp: getMediaDurationFromMessage(message)
                }
              });
            } else {
              fragment = wrapRichText(message.message, {
                ...richTextOptions,
                entities: message.totalEntities,
                maxMediaTimestamp: getMediaDurationFromMessage(message)
              });
            }
          }

          setInnerHTML(messageDiv, fragment);
        }
      }

      if(factCheckBox && isLast) {
        messageDiv.append(factCheckBox);
      }
    }

    if(mids.length > 1) {
      const selection = document.createElement('div');
      selection.classList.add('document-selection');
      container.append(selection);

      container.classList.add('grouped-item');

      if(idx === 0) {
        nameContainer = wrapper;
      }
    }

    wrapper.append(div);
    if(messageDiv) wrapper.append(messageDiv);
    container.append(wrapper);
    return container;
  });

  const containers = await Promise.all(promises);
  messageDiv.append(...containers);

  if(mids.length > 1) {
    bubble.classList.add('is-multiple-documents', 'is-grouped');
  }

  return nameContainer;
}
