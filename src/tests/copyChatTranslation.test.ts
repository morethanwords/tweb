// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {createSignal} from 'solid-js';
import {createSolidMessageBody, makeSolidMessageBodySnapshot} from '@components/chat/bubbleParts/solidMessageBody';
import ChatBubbles from '@components/chat/bubbles';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import {getMiddleware} from '@helpers/middleware';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {copyTextToClipboard} from '@helpers/clipboard';
import type {TextWithEntities} from '@layer';
import {parseHtmlFragment} from '@helpers/dom/htmlToDocumentFragment';
import {getCopiedTextWithEntities} from '@helpers/prepareTextWithEntitiesForCopying';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {makeChannelPost} from '@/tests/helpers/newsPost';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';

const [enabled, setEnabled] = createSignal(true);
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: vi.fn()}));
vi.mock('@hooks/usePeerTranslation', () => ({default: () => ({enabled, language: () => 'en'})}));
vi.mock('@stores/peerLanguage', () => ({
  processMessageForTranslation: async() => {},
  getMessageTranslationSourceToken: () => 'source'
}));

test('Copy follows the displayed chat translation and its formatting until Show Original', async() => {
  registerHotReloadGuard({});
  const message = makeChannelPost(7, 5, 'Der Zug kommt morgen an.');
  message.totalEntities = [{_: 'messageEntityItalic', offset: 4, length: 3}];
  const original = {text: message.message, entities: message.totalEntities};
  const translation: TextWithEntities = {
    _: 'textWithEntities',
    text: 'The train arrives tomorrow.',
    entities: [{_: 'messageEntityBold', offset: 4, length: 5}]
  };
  const pending = deferred<TextWithEntities>();
  const previous = rootScope.managers;
  rootScope.managers = {acknowledged: {appTranslationsManager: {
    translateText: async() => ({cached: false, result: pending.promise})
  }}} as any;
  const bubble = makeMessageBubble(message.peerId!, message.mid!);
  const host = bubble.appendChild(document.createElement('div'));
  host.className = 'bubble-content-wrapper';
  document.body.append(bubble);
  const controller = createSolidMessageBody(host, makeSolidMessageBodySnapshot(message, 1), {translation: {enabled: true}});
  try {
    const bubbles = Object.assign(Object.create(ChatBubbles.prototype), {solidMessageBodies: new Map()});
    bubbles.registerSolidMessageBody(bubble, {message, controller});
    const chat = {
      bubbles, type: ChatType.Chat, peerId: message.peerId, appConfig: {freeze_since_date: 1},
      selection: {isSelecting: false, canSelectBubble: () => true, isMidSelected: () => false},
      getScreenMiddleware: () => getMiddleware().get(),
      getMidsByMid: async() => [message.mid],
      getMessageByPeer: () => message
    };
    const menu = new ChatContextMenu(chat as any, {
      appPeersManager: {isChannel: async() => false},
      appMessagesManager: {canForward: async() => true}
    } as any) as any;
    menu.init = vi.fn();
    bubble.addEventListener('contextmenu', menu.onContextMenu);
    const checkCopy = async({text, entities}: typeof original) => {
      await vi.waitFor(() => expect(host.textContent).toBe(text));
      host.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
      await flushTimers();
      await menu.onCopyClick();
      const [copied, html] = vi.mocked(copyTextToClipboard).mock.lastCall!;
      expect(copied).toBe(text);
      expect(getCopiedTextWithEntities(parseHtmlFragment(html!))).toMatchObject({text, entities});
    };

    await checkCopy(original);
    pending.resolve(translation);
    await checkCopy(translation);
    Object.assign(bubbles, {bubbles: {[makeFullMid(message)]: bubble}, skippedMids: new Set()});
    Object.assign(chat.selection, {isSelecting: true, getSelectedMessages: async() => [message]});
    await checkCopy(translation);
    chat.selection.isSelecting = false;
    setEnabled(false);
    await checkCopy(original);
  } finally {
    controller.dispose();
    bubble.remove();
    rootScope.managers = previous;
  }
});
