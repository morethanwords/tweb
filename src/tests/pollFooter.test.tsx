// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {makeAnsweringManagers} from '@/tests/helpers/answeringManagers';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import {SolidJSHotReloadGuardContext} from '@lib/solidjs/hotReloadGuard';
import rootScope from '@lib/rootScope';
import type {Message, MessageMedia} from '@layer';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let PollMessageContent: typeof import('@components/chat/bubbleParts/pollMessageContent/PollMessageContent').PollMessageContent;

beforeAll(async() => {
  stubComponentGlobals();
  ({PollMessageContent} = await import('@components/chat/bubbleParts/pollMessageContent/PollMessageContent'));
  rootScope.managers = makeAnsweringManagers() as any;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  applyLocalLangPack();
}, 120e3);

test.each([
  [{}, 'No votes yet'],
  [{quiz: true}, 'No answers yet'],
  [{closed: true}, 'No votes'],
  [{closed: true, quiz: true}, 'No answers'],
  [{multiple_choice: true}, 'Select an option']
] as const)('footer with no voters and flags %j', (pFlags, label) => {
  const media: MessageMedia.messageMediaPoll = {
    _: 'messageMediaPoll',
    poll: {
      _: 'poll', id: 1, hash: 1, pFlags,
      question: {_: 'textWithEntities', text: 'Ready?', entities: []},
      answers: ['Yes', 'No'].map((text, i) => ({
        _: 'pollAnswer', option: Uint8Array.of(i), text: {_: 'textWithEntities', text, entities: []}
      }))
    },
    results: {_: 'pollResults', pFlags: {}, total_voters: 0}
  };
  const peerId = (2 as UserId).toPeerId(false);
  const message = {_: 'message', mid: 1, peerId, pFlags: {}, message: '', media} as Message.message;
  const element = document.createElement('div');
  const dispose = render(() => (
    <SolidJSHotReloadGuardContext.Provider value={{rootScope, TranslatableMessageTsx: () => null} as any}>
      <PollMessageContent
        element={element} message={message} media={media} peerId={peerId} isRegularSurface
        poll={media.poll} results={media.results} loadPromises={[]} controls={{}} canSend={async() => true}
      />
    </SolidJSHotReloadGuardContext.Provider>
  ), element);
  onTestFinished(dispose);
  expect(element.textContent).toContain(label);
});
