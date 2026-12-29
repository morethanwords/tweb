import type captureChatSending from '@components/chat/captureChatSending';
import {ChatType} from '@components/chat/chatType';
import showTooltip from '@components/tooltip';
import {toastNew} from '@components/toast';
import anchorCallback from '@helpers/dom/anchorCallback';
import {paymentsWrapExactPrice} from '@helpers/paymentsWrapCurrencyAmount';
import noop from '@helpers/noop';
import {TON_CURRENCY} from '@appManagers/constants';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import bigInt from 'big-integer';

const TOOLTIP_DURATION = 6000;

/** Shows what is staked on the next throw, with the ways to change and to send it. `false`: the user cannot stake here. */
export default async function offerDiceStake({sending, element, container, byKeyboard}: {
  sending: ReturnType<typeof captureChatSending>,
  element: HTMLElement,
  container: HTMLElement,
  byKeyboard?: boolean
}): Promise<boolean> {
  const managers = bindManagersToSession(rootScope.managers);
  // * nor as a suggested post: the stake would carry its price, which the button does not name
  const isRefused = () => {
    const input = sending.getInput();
    return !!input && (input.isEphemeralComposerMode() || !!input.suggestedPost);
  };
  const chat = sending.getInput()?.chat;
  // * a stake goes right away and is seen by the whole chat
  if(!chat || chat.type === ChatType.Scheduled || chat.type === ChatType.Welcome || isRefused()) {
    return false;
  }

  const info = await managers.appMessagesManager.getEmojiGameInfo().catch(noop);
  // * before the answer is looked at: the ordinary tooltip would throw the dice into the chat opened meanwhile
  if(!sending.getInput() || !element.isConnected) return true;
  if(info?._ !== 'messages.emojiGameDiceInfo') return false;

  // * the tab is told too: the popup shows the balance, and the top-up counts what is missing from the one the tab knows
  const refreshBalance = async() => {
    const status = await managers.appPaymentsManager.getStarsStatusTon(true).catch(noop);
    if(status) await managers.appPaymentsManager.updateLocalStarsBalance(status.balance);
  };

  /** `stake` is in nanotons, exactly what the pressed button named. `false`: nothing was sent */
  const send = async(stake: string, isDiscarded = () => false) => {
    if(isRefused()) return false;

    const showTopup = () => {
      // * no `onTopup`: a stake is sent only by a press that names it
      hotReloadGuard.showStarsPopup({itemPrice: stake, ton: true});
    };

    if(await sending.getInput()?.showSlowModeTooltipIfNeeded() || isDiscarded()) return false;

    if(!bigInt(stake).isZero()) {
      const status = await managers.appPaymentsManager.getStarsStatusTon().catch(noop);
      if(isDiscarded()) return false;
      if(status && bigInt(status.balance.amount as string).lt(stake)) {
        await managers.appPaymentsManager.updateLocalStarsBalance(status.balance);
        showTopup();
        return false;
      }
    }

    const params = await sending.prepareParams(isDiscarded);
    if(!params) return false;

    managers.appMessagesManager.sendStakeDice({...params, stake, gameHash: info.game_hash}).then(() => {
      if(!bigInt(stake).isZero()) void refreshBalance();
    }, async(error: ApiError) => {
      if(error?.type === 'BALANCE_TOO_LOW') {
        await refreshBalance();
        showTopup();
      } else if(error && RepayRequestHandler.canHandleError(error)) {
        // * the message costs more Stars by now: the next throw asks for the new price
        managers.appProfileManager.refreshFullPeer(params.peerId!);
        toastNew({
          langPackKey: 'PaidMessages.FailedToPayForMessage',
          langPackArguments: [1, i18n('Stars', [+error.type.split('_').pop()!])]
        });
      }
    });
    const input = sending.getInput();
    input?.onMessageSent(false);
    if(input?.helperType === 'reply') input.dropReply();
    return true;
  };

  const change = async() => {
    void refreshBalance();
    const {default: showEmojiStakePopup} = await import('@components/popups/emojiStake');
    showEmojiStakePopup({managers, info, onSubmit: send});
  };

  // * the tooltip is out of the focus order and is gone in seconds; the popup has the last stake in it
  if(byKeyboard) {
    void change();
    return true;
  }

  const stake = String(info.prev_stake);
  const amount = document.createElement('b');
  amount.append(paymentsWrapExactPrice(stake, TON_CURRENCY));

  // * the links stay under the pointer while the tooltip fades out: a second press would stake twice
  let pressed = false;
  const link = (callback: () => void) => anchorCallback(() => {
    if(pressed) return;
    pressed = true;
    close();
    callback();
  });

  const {close} = showTooltip({
    element,
    container,
    vertical: 'top',
    textElement: i18n('Dice.Stake', [
      amount,
      link(change),
      link(() => void send(stake))
    ])
  });
  setTimeout(close, TOOLTIP_DURATION);

  return true;
}
