// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {createRoot} from 'solid-js';
import {createStore} from 'solid-js/store';
import {usePollMutations} from '@components/chat/bubbleParts/pollMessageContent/usePollMutations';

const managers = vi.hoisted(() => ({
  appPollsManager: {sendVote: vi.fn(async() => {}), addPollAnswer: vi.fn(async() => {})}
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => ({rootScope: {managers}})}));

beforeEach(() => vi.clearAllMocks());

async function answer(pFlags: Record<string, boolean>, isRegularSurface: boolean) {
  const message = {_: 'message', mid: 10, pFlags, media: {_: 'messageMediaPoll'}} as any;
  const [newOption] = createStore({text: 'Mine', entities: []} as any);
  await createRoot(async(dispose) => {
    const {sendVoteMutation, addOptionMutation} = usePollMutations({
      getOverridenMessage: () => message,
      isRegularSurface: () => isRegularSurface,
      isShowingResult: () => false,
      initialIdxFromShuffledIdx: (idx) => idx,
      newOption,
      activeVoteRestriction: () => undefined,
      onVoteRestriction: () => {},
      showVoteRestriction: () => {},
      onSuccess: () => {}
    });
    await sendVoteMutation.mutateAsync([0]);
    await addOptionMutation.mutateAsync(undefined as never);
    dispose();
  });
}

test('a poll of the chat takes a vote and an option', async() => {
  await answer({}, true);
  expect(managers.appPollsManager.sendVote).toHaveBeenCalledOnce();
  expect(managers.appPollsManager.addPollAnswer).toHaveBeenCalledOnce();
});

test.each([
  ['a scheduled poll', {is_scheduled: true}, true],
  ['a poll shown outside the history', {}, false]
])('%s takes neither: under its id the chat has another message', async(_, pFlags, isRegularSurface) => {
  await answer(pFlags as Record<string, boolean>, isRegularSurface);
  expect(managers.appPollsManager.sendVote).not.toHaveBeenCalled();
  expect(managers.appPollsManager.addPollAnswer).not.toHaveBeenCalled();
});
