/**
 * How many photos the profile carousel has for a chat / channel.
 *
 * `messages.getHistory` counts only photos that have a service message; when the current photo has none, it is
 * synthesized on top of the whole history and the server count is one short (the carousel would never move).
 */
export default function getChatPhotosCount(
  historyCount: number,
  loadedCount: number,
  isCurrentSynthesized: boolean
) {
  const count = historyCount ?? loadedCount;
  return isCurrentSynthesized ? count + 1 : count;
}
