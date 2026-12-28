import {createSignal} from 'solid-js';
import toastError from '@components/toastError';
import Modes from '@config/modes';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type MonoforumDialogsStorage from '@lib/storages/monoforumDialogs';
import rootScope from '@lib/rootScope';

/** Accepts or declines a suggested post once: its popup is through after the server's answer, and stays for another try after a refusal */
export default function useSuggestedPostApproval(errorContext: string, onDone: () => void, getButton: () => HTMLElement) {
  const [isSending, setIsSending] = createSignal(false);

  const send = async(params: Parameters<MonoforumDialogsStorage['toggleSuggestedPostApproval']>[0]) => {
    if(isSending()) return;
    setIsSending(true);
    const managers = bindManagersToSession(rootScope.managers);
    try {
      await managers.monoforumDialogsStorage.toggleSuggestedPostApproval(params);
    } catch(err) {
      toastError(err as ApiError, errorContext, managers);
      setIsSending(false);
      // * disabled while it was sent, the button has let go of the focus
      if(Modes.a11y) refocusIfLost(getButton());
      return;
    }

    onDone();
  };

  return {isSending, send};
}
