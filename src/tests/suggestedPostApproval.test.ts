// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/a11yLayer';
import {createRoot} from 'solid-js';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({toastError: vi.fn(), toggle: vi.fn()}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));
vi.mock('@lib/rootScope', () => ({default: {managers: {monoforumDialogsStorage: {toggleSuggestedPostApproval: mocks.toggle}}}}));

import useSuggestedPostApproval from '@components/chat/bubbleParts/useSuggestedPostApproval';

test('an answer to a suggested post goes once, and a refusal leaves its popup for another try', async() => {
  const params = {parentPeerId: -5 as PeerId, messageId: 10};
  const onDone = vi.fn();
  const button = document.createElement('button');
  document.body.append(button);
  const {isSending, send} = createRoot(() => useSuggestedPostApproval('accept', onDone, () => button));

  const refused = deferred<void>();
  mocks.toggle.mockReturnValueOnce(refused.promise);
  const sending = send(params);
  await send(params);
  expect(mocks.toggle).toHaveBeenCalledOnce();
  expect(isSending()).toBe(true);
  refused.reject({type: 'BALANCE_TOO_LOW'});
  await sending;
  expect(mocks.toastError).toHaveBeenCalledOnce();
  expect(isSending()).toBe(false);
  expect(document.activeElement).toBe(button);
  expect(onDone).not.toHaveBeenCalled();

  mocks.toggle.mockResolvedValueOnce(undefined);
  await send(params);
  expect(onDone).toHaveBeenCalledOnce();
});
