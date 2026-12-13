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
  let nameContainer: HTMLElement;
  const {peerId} = message;
  // * an album's others asked for, as the chat has them; one of no album is all of it — whether or not its chat has it:
  // * one drawn from a copy (News's post, whose chat is another channel's) is in none
  const mids = albumMustBeRenderedFull && message.grouped_id ? await chat.getMidsByMid(message.peerId, message.mid) : [message.mid];

  const given = message;
  const promises = mids.map(async(mid, idx, arr) => {
    // * the message given as it is (one drawn from a copy — News's post, its text cut or translated — whose chat is
    // * another's, has none in its chat); an album's others as the chat has them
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

    let messageDiv: HTMLElement;
    if(message.message || (isLast && factCheckBox)) {
      messageDiv = document.createElement('div');
      messageDiv.classList.add('document-message');
    }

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

    if(factCheckBox && messageDiv && isLast) {
      messageDiv.append(factCheckBox);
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

    wrapper.append(...[div, messageDiv].filter(Boolean));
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
