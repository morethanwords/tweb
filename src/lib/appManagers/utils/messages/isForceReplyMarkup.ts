import type {ReplyMarkup} from '@layer';

/** Layer 229 moved the force-reply bit onto the keyboard markups themselves: they ask for a reply like `replyKeyboardForceReply` does */
export default function isForceReplyMarkup(replyMarkup: ReplyMarkup): replyMarkup is
  ReplyMarkup.replyKeyboardForceReply | ReplyMarkup.replyKeyboardMarkup | ReplyMarkup.replyInlineMarkup {
  return replyMarkup?._ === 'replyKeyboardForceReply' ||
    ((replyMarkup?._ === 'replyKeyboardMarkup' || replyMarkup?._ === 'replyInlineMarkup') &&
      !!replyMarkup.pFlags.force_reply);
}
