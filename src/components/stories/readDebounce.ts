import debounce from '@helpers/schedulers/debounce';

/**
 * Marks stories as read at most once in `ms`: at once for the first call, and for the last of the burst after it.
 * What is read is the highest id asked for, not the last one: going back to an earlier story inside the window
 * must not leave the one that was shown before it unread (`stories.readStories` only grows).
 */
export default function createReadDebounce(read: (maxId: number) => void, ms = 5e3) {
  let maxId = 0;
  const debounced = debounce(() => read(maxId), ms, true, true);
  const readDebounced = (id: number) => {
    maxId = Math.max(maxId, id);
    return debounced();
  };
  readDebounced.isDebounced = debounced.isDebounced;
  readDebounced.clearTimeout = debounced.clearTimeout;
  readDebounced.getMaxId = () => maxId;
  return readDebounced;
}
