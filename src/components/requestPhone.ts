import type {AppManagers} from '@lib/managers';
import type {SendContactArgs} from '@appManagers/appMessagesManager';
import confirmationPopup from '@components/confirmationPopup';
import rootScope from '@lib/rootScope';
import {i18n} from '@lib/langPack';

export type RequestPhoneOptions = Pick<SendContactArgs, 'peerId' | 'threadId' | 'replyToMsgId'>;

/**
 * Asks the user whether to share their phone number with a chat (a bot's keyboard, a mini app) and, if they agree,
 * sends it there as their contact.
 *
 * `unblockBot`: a bot the user blocked is unblocked first, so that the contact can reach it — but only after the
 * user agreed: a cancel or a closed popup leaves the block as it was (as tdesktop, Android and Web A do). The
 * question then says the bot will be unblocked, as Android's does (BotWebViewContainer, `web_app_request_phone`).
 */
export default async function requestPhone({managers, unblockBot, holdPresses, isGone, ...options}: RequestPhoneOptions & {
  managers: AppManagers,
  unblockBot?: boolean,
  /** the question comes up by itself, under whatever the user was pressing (a mini app's) */
  holdPresses?: boolean,
  /** the one that asks went out of sight while the block was read: refused without asking */
  isGone?: () => boolean
}) {
  const contactPeerId = rootScope.myId;
  const isBlocked = unblockBot && await managers.appProfileManager.isUserBlocked(options.peerId.toUserId());

  if(isGone?.()) throw new Error('OUT_OF_SIGHT');

  let description: DocumentFragment | undefined;
  if(isBlocked) {
    description = document.createDocumentFragment();
    description.append(i18n('AreYouSureShareMyContactInfoBot'), '\n\n', i18n('AreYouSureShareMyContactInfoBotUnblock'));
  }

  await confirmationPopup({
    holdPresses,
    titleLangKey: 'ShareYouPhoneNumberTitle',
    button: {
      langKey: 'OK'
    },
    descriptionLangKey: description ? undefined : 'AreYouSureShareMyContactInfoBot',
    description
  });

  if(isBlocked) {
    await managers.appMessagesManager.unblockBot(options.peerId.toUserId());
  }

  return managers.appMessagesManager.sendContact({...options, contactPeerId});
}
