// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {makeUser} from '@/tests/helpers/contactsManager';

test('a profile avatar given its peer at first render follows the name and its color', async() => {
  stubComponentGlobals();
  const {avatarNew} = await import('@components/avatarNew');
  const {default: rootScope} = await import('@lib/rootScope');
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  const user = makeUser(42, 'Anna');
  const peerId = user.id.toPeerId(false);
  const middleware = getMiddleware();
  const managers = rootScope.managers;
  const getPeer = vi.spyOn(apiManagerProxy, 'getPeer').mockReturnValue(user);
  rootScope.managers = {appAvatarsManager: {isAvatarCached: async() => false}} as unknown as typeof managers;
  try {
    const avatar = avatarNew({middleware: middleware.get(), size: 'full', isBig: true});
    await avatar.render({peerId});
    expect(avatar.node.textContent).toBe('A');

    getPeer.mockReturnValue({...user, first_name: 'Kate', color: {_: 'peerColor', color: 3}});
    rootScope.dispatchEventSingle('peer_title_edit', {peerId});
    await Promise.resolve();
    expect(avatar.node.textContent).toBe('K');
    expect(avatar.color()).toBe('green');
  } finally {
    middleware.destroy();
    getPeer.mockRestore();
    rootScope.managers = managers;
  }
}, 120_000);
