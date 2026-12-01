import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';
import setSandboxPremium from '@components/popupSandbox/premium';

// The popup sandbox, opened over a signed-in app, shows a story's popup with or without Premium whatever the account
// has. That is its own tab's: the account's other tabs keep showing the Premium it has, then and after the popup closes.

test('the sandbox\'s Premium is heard in its tab only, and so is the one it gives back', async() => {
  const invokeVoid = vi.fn();
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid} as any);
  const heard: boolean[] = [];
  const listener = (isPremium: boolean) => heard.push(isPremium);
  rootScope.addEventListener('premium_toggle', listener);

  try {
    const restore = setSandboxPremium(!rootScope.premium);
    restore();
    await pause(0);

    expect(heard).toEqual([!rootScope.premium, rootScope.premium]);
    expect(invokeVoid, 'told to the other tabs').not.toHaveBeenCalledWith('event', expect.anything());
  } finally {
    rootScope.removeEventListener('premium_toggle', listener);
  }
});
