// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';

import {AppImManager} from '@lib/appImManager';
import internalLinkProcessor from '@lib/internalLinkProcessor';

test('a username is looked up the way every link to one is, and one that did not open opens nothing', async() => {
  const managers = {};
  // * tells about the failure itself and resolves with nothing
  const resolveLinkUsername = internalLinkProcessor.resolveLinkUsername = vi.fn(async() => undefined as any);
  const host = Object.assign(Object.create(AppImManager.prototype), {managers, op: vi.fn()});

  await host.openUsername({userName: 'durov'});
  expect(resolveLinkUsername).toHaveBeenCalledExactlyOnceWith('durov', managers);
  expect(host.op).not.toHaveBeenCalled();

  const peer = {_: 'user', id: 1};
  resolveLinkUsername.mockResolvedValueOnce(peer);
  await host.openUsername({userName: 'durov'});
  expect(host.op).toHaveBeenCalledExactlyOnceWith({peer, userName: 'durov'});
});
