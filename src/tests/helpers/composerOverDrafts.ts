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

export const SAVE_DELAY = 2500;

export const draftKey = ({peerId, threadId, monoforumThreadId}: ChatTarget) => getPeerThreadKey(peerId, threadId || monoforumThreadId);

export const flush = () => new Promise((resolve) => setImmediate(resolve));

export function useComposersOverDrafts() {
  let drawFrame: ReturnType<typeof drawnByHand>;
  const unmount: Array<() => void> = [];
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    drawFrame = drawnByHand();
  });
  afterEach(() => {
    drawFrames();
    vi.restoreAllMocks();
    vi.useRealTimers();
    unmount.splice(0).forEach((callback) => callback());
  });

  const drawFrames = () => {
    while(drawFrame.asked()) drawFrame();
  };
  const settle = async() => {
    await flush();
    drawFrames();
  };

  function mount({drafts = {}, isMonoforum = false, canWriteRich = true}: {
    drafts?: Record<string, DraftMessage.draftMessage>,
    isMonoforum?: boolean,
    canWriteRich?: boolean
  } = {}) {
    const field = new InputField({withLinebreaks: true});
    document.body.append(field.container);
    const editor = createChatInputEditor(field.input);
    unmount.push(() => {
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
      onMessageInput: vi.fn(() => {
        if(!host.editMsgId && !host.processingDraftMessage) host.saveDraftDebounced();
      })
    });
    host.saveDraftDebounced = debounce(() => host.saveDraft(), SAVE_DELAY, false, true);
    host.setChatListeners();

    // Chat.setPeer changes the chat IDs before the old list is cleaned, so keep go and jump separate.
    const go = (target: ChatTarget) => {
      listeners.get('peer_changing')(host.chat);
      Object.assign(host.chat, {threadId: undefined, monoforumThreadId: undefined}, target);
    };
    const jump = () => listMiddleware.clean();
    const clean = (): void => void host.clearInput();
    const layOut = () => {
      jump();
      clean();
      return host.updateMessageInput(true, true, {});
    };
    const open = async(target: ChatTarget) => {
      go(target);
      await layOut();
      await settle();
    };
    const type = (text: string) => {
      editor.setTextWithEntities(text);
      host.onMessageInput();
    };
    const fromElsewhere = (target: ChatTarget, value: string | DraftMessage.draftMessage) => {
      const draft = drafts[draftKey(target)] = typeof(value) === 'string' ? draftMessage({message: value}) : value;
      listeners.get('draft_updated')({...target, draft});
    };
    return {host, editor, syncDraft: appDraftsManager.syncDraft, holdDrafts, go, jump, clean, layOut, open, type, fromElsewhere};
  }

  return {mount, settle};
}
