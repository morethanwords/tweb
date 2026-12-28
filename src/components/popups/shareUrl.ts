import {getChatTarget} from '@components/chat/chatTarget';
import rootScope from '@lib/rootScope';
import {LangPackKey} from '@lib/langPack';
import {copyTextToClipboard} from '@helpers/clipboard';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import PaidMessagesInterceptor, {ConfirmedPaymentResult, PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {createCopyLinkFooter, PopupPickUserOptions, showSharingPickerPopup} from '@components/popups/pickUser';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import type {JSX} from 'solid-js';

// Per-peer steps run sequentially: each `prepareStarsForPayment` may surface
// its own confirmation flow, and concurrent prompts would stomp on each
// other. A rejected payment skips that peer instead of aborting the whole
// batch (matches the legacy single-peer behavior, which threw — effectively
// the same: no message sent — but cleaner when multiple peers are queued).
export type ShareUrlOptions = {
  // A function when the link is a choice the picker offers (`option`): read at the copy, and once
  // at the send, so every recipient of one batch gets the same link.
  url: string | (() => string),
  copyLangKey?: () => LangPackKey,
  option?: () => JSX.Element,
  multiSelect?: boolean,
  openAfter?: boolean,
  toastKey?: LangPackKey,
  toastKeyForSelf?: LangPackKey,
  toastKeyForMany?: LangPackKey
};

export type ShareTarget = {peerId: PeerId, threadId?: number, monoforumThreadId?: PeerId};

export type ShareToPeersOptions = Omit<ShareUrlOptions, 'url'> & Pick<PopupPickUserOptions, 'footer' | 'onChange'> & {
  send: (managers: AppManagers, target: ShareTarget, confirmedPaymentResult: ConfirmedPaymentResult | undefined) => void,
  chatRightsActions?: PopupPickUserOptions['chatRightsActions']
};

export function shareToPeers(options: ShareToPeersOptions) {
  return showSharingPickerPopup({
    multiSelect: options.multiSelect,
    chatRightsActions: options.chatRightsActions,
    footer: options.footer,
    onChange: options.onChange,
    onSelect: async(chosen) => {
      const managers = bindManagersToSession(rootScope.managers);
      let sent = 0;
      for(const target of chosen) {
        const preparedPayment = await PaidMessagesInterceptor.prepareStarsForPayment({
          messageCount: 1,
          peerId: target.peerId
        });
        if(preparedPayment === PAYMENT_REJECTED) continue;

        options.send(managers, target, preparedPayment);

        ++sent;
      }

      if(!sent) return;

      const isMulti = chosen.length > 1;
      const single = chosen[0];

      if(!isMulti && options.openAfter) {
        hotReloadGuard.appImManager.setInnerPeer(getChatTarget(single));
        return;
      }

      if(isMulti) {
        const key = options.toastKeyForMany || options.toastKey;
        if(key) {
          toastNew({langPackKey: key, langPackArguments: [sent]});
        }
      } else if(options.toastKey || options.toastKeyForSelf) {
        const isSelf = single.peerId === rootScope.myId;
        const key = isSelf ? (options.toastKeyForSelf || options.toastKey) : options.toastKey;
        if(key) {
          toastNew({
            langPackKey: key,
            langPackArguments: [await wrapPeerTitle({peerId: single.peerId})]
          });
        }
      }
    }
  });
}

export default function shareUrlToPeers(options: ShareUrlOptions): void {
  const {url} = options;
  const readUrl = typeof(url) === 'function' ? url : () => url;
  let sendingUrl: string | undefined;

  const copyFooter = options.multiSelect && createCopyLinkFooter({
    confirmLangKey: 'Send',
    copyLangKey: options.copyLangKey,
    option: options.option,
    copy: () => {
      copyTextToClipboard(readUrl());
      toastNew({langPackKey: 'LinkCopied'});
    },
    confirm: () => {
      if(sendingUrl !== undefined) return;
      sendingUrl = readUrl();
      popup.finalize().finally(() => sendingUrl = undefined);
    }
  });

  const popup = shareToPeers({
    ...options,
    ...(copyFooter || {}),
    send: (managers, {peerId, threadId, monoforumThreadId}, confirmedPaymentResult) => {
      managers.appMessagesManager.sendText({
        peerId,
        threadId,
        text: sendingUrl ?? readUrl(),
        replyToMonoforumPeerId: monoforumThreadId,
        confirmedPaymentResult
      });
    }
  });
}
