import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@/pages/cards/SignQRCard', () => {
  throw new Error('the chunk could not be loaded');
});

// * The start loads the code of the sign-in card it is going to open while it waits for other things, and does not
// * mind a failure: the card may never open (a t.me link hands the sign-in over), and its render loads it again. A
// * failed preload leaves no unhandled rejection behind
describe('a sign-in card loaded ahead', () => {
  test('that fails is no unhandled rejection', async() => {
    stubBrowserGlobals();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const {preloadCard} = await import('@/pages/AuthCardsHost');
      await expect(preloadCard('signQR')).rejects.toThrow();
      // * the rejections of the chains made on it are reported once the microtasks are done
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

// * The card the start loaded ahead is the one its flow opens on: a failed load of it - its code, or its stylesheet,
// * which the bundler's loader takes as loaded once it has tried it, so that the render's retry would show the card
// * unstyled - goes the way of any part of the start that did not load (`onStartImportFailed`). A card loaded ahead
// * for another state (the sign-in handed over by a link) is not the start's concern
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
      // * as the start's recovery does, it throws the error on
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
