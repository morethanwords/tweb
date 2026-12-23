import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@/pages/cards/SignQRCard', () => {
  throw new Error('the chunk could not be loaded');
});

describe('a sign-in card loaded ahead', () => {
  test('that fails is no unhandled rejection', async() => {
    stubBrowserGlobals();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const {preloadCard} = await import('@/pages/AuthCardsHost');
      await expect(preloadCard('signQR')).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('the start\'s card loaded ahead, failed', () => {
  const qrState = {_: 'authStateSignQr'} as const;

  test('is handed to the start\'s recovery when the flow opens on it', async() => {
    stubBrowserGlobals();
    const {preloadAuthFlow, onPreloadedCardFailed} = await import('@/pages/mountAuthFlow');
    await expect(preloadAuthFlow(qrState)).rejects.toThrow();

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const onFailed = vi.fn((err: unknown) => {
        throw err;
      });
      onPreloadedCardFailed(qrState, onFailed);
      await vi.waitFor(() => expect(onFailed).toHaveBeenCalledTimes(1));
      expect(onFailed.mock.calls[0][0]).toBeInstanceOf(Error);

      const other = vi.fn();
      onPreloadedCardFailed({_: 'authStateSignIn'}, other);
      onPreloadedCardFailed({...qrState}, other);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(other).not.toHaveBeenCalled();
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
