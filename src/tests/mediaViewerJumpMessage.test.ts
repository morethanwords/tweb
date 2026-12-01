import runJump from '@components/mediaViewer/jumpMessage';

function make(message: any) {
  const state = {latest: true, closing: false};
  const opened: any[] = [];
  const jump = () => runJump({
    isLatest: () => state.latest,
    isClosing: () => state.closing,
    getMessage: async() => message,
    open: (message) => opened.push(message)
  });
  return {state, jump, opened};
}

describe('a jump of the media viewer', () => {
  test('opens the message while it is the latest jump and the viewer is open', async() => {
    const {jump, opened} = make({mid: 5});
    await jump();
    expect(opened).toEqual([{mid: 5}]);
  });

  test.each([
    ['the viewer was closed', (state: {latest: boolean, closing: boolean}) => state.closing = true],
    ['a later jump was asked for', (state: {latest: boolean, closing: boolean}) => state.latest = false]
  ])('is dropped when %s while the message was read', async(_, change) => {
    const {jump, state, opened} = make({mid: 5});
    const promise = jump();
    change(state);
    await promise;
    expect(opened).toEqual([]);
  });

  test('is dropped when the message is gone', async() => {
    const {jump, opened} = make(undefined);
    await jump();
    expect(opened).toEqual([]);
  });

  test('opens before anything queued behind the answer runs, with nothing awaited between the checks and the slide', async() => {
    const message = {mid: 5};
    const answer = Promise.resolve(message);
    let closing = false;
    const closingAtOpen: boolean[] = [];
    const promise = runJump({
      isLatest: () => true,
      isClosing: () => closing,
      getMessage: () => answer,
      open: () => closingAtOpen.push(closing)
    });
    // * queued right behind the jump's own continuation: a yield before the open would let it come first
    void answer.then(() => closing = true);
    await promise;
    expect(closingAtOpen).toEqual([false]);
  });
});
