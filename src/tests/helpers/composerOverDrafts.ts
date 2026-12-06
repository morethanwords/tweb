import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import type {ChatTarget} from '@components/chat/chatTarget';
import InputField from '@components/inputField';
import createChatInputEditor from '@components/chat/inputEditor';
import {makeDraftSyncManager} from '@/tests/helpers/draftSync';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {draftMessage} from '@/tests/helpers/drafts';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
import {NULL_PEER_ID} from '@appManagers/constants';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import debounce from '@helpers/schedulers/debounce';
import noop from '@helpers/noop';
import type {DraftMessage} from '@layer';

/** how long the composer waits after a change of the field's to save its draft (`saveDraftDebounced`) */
export const SAVE_DELAY = 2500;

/** the key the drafts keep a chat's draft under */
export const draftKey = ({peerId, threadId, monoforumThreadId}: ChatTarget) => getPeerThreadKey(peerId, threadId || monoforumThreadId);

/** what the field and the drafts set off is through, but for timers and frames */
export const flush = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Composers over the app's drafts, for the tests of a suite: a real field and editor, the composer's own chat listeners
 * and its draft's way (`clearInput`, `setDraft`, `setInputValue`, `saveDraft`, `clearHelper`), the app's
 * AppDraftsManager, and frames drawn by hand; timers are the test's to run
 */
export function useComposersOverDrafts() {
  let drawFrame: ReturnType<typeof drawnByHand>;
  const unmount: Array<() => void> = [];
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    drawFrame = drawnByHand();
  });
  afterEach(() => {
    // * the frames asked for are drawn: the composer's frames go in one the app asks for once, till it is drawn
    drawFrames();
    vi.restoreAllMocks();
    vi.useRealTimers();
    unmount.splice(0).forEach((callback) => callback());
  });

  const drawFrames = () => {
    while(drawFrame.asked()) drawFrame();
  };
  /** what is set off is through, its frames drawn */
  const settle = async() => {
    await flush();
    drawFrames();
  };

  /**
   * A composer no chat is open in yet. The drafts hold `drafts` (by `draftKey`), and their answers to the field's reads
   * (`getDraft`) wait while `holdDrafts` does
   */
  function mount({drafts = {}, isMonoforum = false, canWriteRich = true}: {
    drafts?: Record<string, DraftMessage.draftMessage>,
    isMonoforum?: boolean,
    canWriteRich?: boolean
  } = {}) {
    const field = new InputField({withLinebreaks: true});
    document.body.append(field.container);
    const editor = createChatInputEditor(field.input);
    unmount.push(() => {
      // * the field's editor as it is then: one of another schema may have taken its place
      host.richMessageInput.editor.destroy();
      field.container.remove();
    });

    const {manager} = makeDraftSyncManager({drafts});
    let held: Promise<void>;
    const holdDrafts = () => {
      const hold = deferredPromise<void>();
      held = hold;
      return () => hold.resolve();
    };
    const appDraftsManager = {
      syncDraft: vi.fn((args: Parameters<typeof manager.syncDraft>[0]) => manager.syncDraft(args)),
      getDraft: vi.fn(async(peerId: PeerId, threadId?: number) => {
        await held;
        return manager.getDraft(peerId, threadId);
      })
    };
    // * the composer's waits are the chat's list's (`ChatInput.getMiddleware`): the next list drops them, after
    // * `Chat.setPeer` has changed the chat's ids
    const listMiddleware = getMiddleware();
    const listeners = new Map<string, (...args: any[]) => void>();
    const host = Object.assign(Object.create(ChatInput.prototype), {
      chat: {
        type: ChatType.Chat,
        isMonoforum,
        peerId: NULL_PEER_ID,
        container: document.createElement('div'),
        bubbles: {getMiddleware: (callback?: () => boolean) => listMiddleware.get(callback)}
      },
      chatInput: document.createElement('div'),
      messageInput: field.input,
      richMessageInput: {
        editor,
        canWriteRich,
        requireRich: noop,
        syncEditorSchema: noop,
        prepareForRichMessage: noop,
        field: Object.assign(field, {measureHeight: noop})
      },
      listenerSetter: {add: () => (event: string, callback: (...args: any[]) => void) => listeners.set(event, callback)},
      messageEditingGeneration: 0,
      inputValueGeneration: 0,
      draftSaveRevision: 0,
      ownSends: [],
      managers: {appDraftsManager},
      effect: (): DocId => undefined,
      setEffect: noop,
      setMessageInputEditable: noop,
      updateMessageInputPlaceholder: () => ({oldKey: 'Message', oldArgs: [] as any[]}),
      updateKeyboardPlaceholder: noop,
      updateEphemeralComposer: noop,
      updateSendBtn: noop,
      center: noop,
      btnSuggestPost: document.createElement('button'),
      canShowSuggestPostButton: () => false,
      inputState: {set: noop},
      setCurrentHover: noop,
      // * as the field's input asks for a save, but for an edit's and a draft's coming in
      onMessageInput: vi.fn(() => {
        if(!host.editMsgId && !host.processingDraftMessage) host.saveDraftDebounced();
      })
    });
    host.saveDraftDebounced = debounce(() => host.saveDraft(), SAVE_DELAY, false, true);
    host.setChatListeners();

    /** another chat opened: its ids change before its list and the field are replaced, as `Chat.setPeer` has it */
    const go = (target: ChatTarget) => {
      listeners.get('peer_changing')(host.chat);
      Object.assign(host.chat, {threadId: undefined, monoforumThreadId: undefined}, target);
    };
    /** the chat's list replaced by another of the same chat (`ChatBubbles.setPeer` of a jump within it) */
    const jump = () => listMiddleware.clean();
    /** the field cleared to take the chat's draft back (`clearInput`: the chat's opening, a message sent, an edit closed) */
    const clean = (): void => void host.clearInput();
    /**
     * the chat's opening: its list put up in the last one's place (`ChatBubbles.setPeer`), the field cleared (`cleanup`)
     * and laid out (`updateMessageInput`), which asks for the draft again
     */
    const layOut = () => {
      jump();
      clean();
      return host.updateMessageInput(true, true, {});
    };
    /** a chat opened, laid out, and its draft back in the field */
    const open = async(target: ChatTarget) => {
      go(target);
      await layOut();
      await settle();
    };
    /** the user writes in the field */
    const type = (text: string) => {
      editor.setTextWithEntities(text);
      host.onMessageInput();
    };
    /**
     * a draft of the chat saved elsewhere (another device, another tab; a text, or the draft whole), or the echo of one of
     * the field's own: the drafts keep it and tell the field
     */
    const fromElsewhere = (target: ChatTarget, value: string | DraftMessage.draftMessage) => {
      const draft = drafts[draftKey(target)] = typeof(value) === 'string' ? draftMessage({message: value}) : value;
      listeners.get('draft_updated')({...target, draft});
    };
    return {host, editor, syncDraft: appDraftsManager.syncDraft, holdDrafts, go, jump, clean, layOut, open, type, fromElsewhere};
  }

  return {mount, settle};
}
