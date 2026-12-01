/**
 * A request kept for whoever asks next - while it is on its way, and once answered - but not once it has failed:
 * then it is forgotten, if it is still the one kept, and the next ask goes to the server again instead of getting
 * that failure for the rest of the session (one dropped connection or flood wait would leave a panel empty until a
 * reload). The failure still reaches whoever waits for it. A failure the server asks to wait out (`retryAfter` gives
 * the wait in ms) is kept for that long, so that the asks in between are not sent before it allows.
 *
 *   return this.x ??= forgetFailedRequest(this.apiManager.invokeApi(...), () => this.x, () => this.x = undefined);
 */
// * the longest delay a timer takes
const MAX_TIMEOUT = 2 ** 31 - 1;

export default function forgetFailedRequest<T>(
  promise: Promise<T>,
  kept: () => unknown,
  forget: () => void,
  retryAfter?: (error: unknown) => number
): Promise<T> {
  promise.catch((error) => {
    const forgetIfKept = () => {
      if(kept() === promise) forget();
    };

    const wait = retryAfter?.(error);
    if(wait > 0) setTimeout(forgetIfKept, Math.min(wait, MAX_TIMEOUT));
    else forgetIfKept();
  });

  return promise;
}
