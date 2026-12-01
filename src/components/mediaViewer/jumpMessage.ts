/**
 * A jump of the media viewer (an arrow held, a step): the message is read from the worker before the slide moves, and
 * what the viewer is by the time it arrives decides whether the jump is still wanted — the viewer closed (Esc pressed
 * meanwhile), a later jump asked for (it is the one that opens, even when it comes back to the same target), or the
 * message gone (deleted, no longer in the history). The slide opens in the very task the answer arrives in.
 */
export default async function runJump<M>(options: {
  isLatest: () => boolean,
  isClosing: () => boolean,
  getMessage: () => MaybePromise<M>,
  open: (message: M) => void
}) {
  const message = await options.getMessage();
  if(!message || options.isClosing() || !options.isLatest()) return;
  options.open(message);
}
