/**
 * A jump of the viewer (an arrow held, a step): the message is read from the worker first, and by the time it arrives
 * the jump is dropped if the viewer closed, a later jump was asked for, or the message is gone. The slide opens in the
 * very task the answer arrives in.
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
