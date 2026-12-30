import {setDirection} from '@helpers/dom/setInnerHTML';
import {Message, MessageEntity, MessageReplyHeader, StoryItem} from '@layer';
import ReplyContainer from '@components/chat/replyContainer';
import {setPeerColorToElement} from '@components/peerColors';
import ripple from '@components/ripple';
import wrapPeerColorPattern from '@components/wrappers/peerColorPattern';
import {getReplyQuote} from '@lib/richQuote';

export type WrapPinnedContainerOptions = {
  title: string | HTMLElement | DocumentFragment,
  subtitle?: WrapPinnedContainerOptions['title'],
  message?: Message.message | Message.messageService,
  storyItem?: StoryItem.storyItem,
  isChatSensitive?: boolean,
  savedMusicDocId?: DocId
};

export type WrapReplyOptions = WrapPinnedContainerOptions & {
  setColorPeerId?: PeerId,
  useHighlightingColor?: boolean,
  colorAsOut?: boolean,
  isStoryExpired?: boolean,
  isQuote?: boolean,
  noBorder?: boolean,
  replyHeader?: MessageReplyHeader,
  quote?: {text: string, entities?: MessageEntity[]},
  canTranslate?: boolean,
  loadPromises?: Promise<any>[]
} & WrapSomethingOptions;

export default function wrapReply(options: WrapReplyOptions) {
  const replyContainer = new ReplyContainer('reply');
  const fillPromise = replyContainer.fill!(options);

  replyContainer.container.classList.add('quote-like', 'quote-like-hoverable', 'quote-like-border');
  setDirection(replyContainer.container);
  replyContainer.border.remove();
  ripple(replyContainer.container);

  if(options.isQuote) {
    replyContainer.container.classList.add('quote-like-icon');
    replyContainer.container.classList.add('reply-multiline');
  }

  if(options.noBorder) {
    replyContainer.container.classList.remove('quote-like-border');
  }

  const {setColorPeerId} = options;
  if(setColorPeerId !== undefined) {
    setPeerColorToElement({
      peerId: setColorPeerId,
      element: replyContainer.container,
      messageHighlighting: options.useHighlightingColor,
      colorAsOut: options.colorAsOut
    });

    wrapPeerColorPattern({
      peerId: setColorPeerId,
      container: replyContainer.container,
      middleware: options.middleware,
      withCollectible: true
    });
  }

  // * the quote is in the reply itself: it stays when the message replied to is deleted. One still loading may turn out withheld
  const hasQuote = options.quote || (
    options.replyHeader?._ === 'messageReplyHeader' &&
    options.replyHeader.reply_to_msg_deleted &&
    getReplyQuote(options.replyHeader)
  );
  if(!options.subtitle && !options.message && !options.storyItem && !options.isStoryExpired && !hasQuote) {
    replyContainer.container.classList.add('reply-no-subtitle');
    replyContainer.subtitle.remove();
  }

  return {container: replyContainer.container, fillPromise, fill: replyContainer.fill!};
}
