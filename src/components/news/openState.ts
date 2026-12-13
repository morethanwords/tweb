import {batch, createRoot, createSignal} from 'solid-js';
import type {NewsPost} from '@components/news/feed';

/**
 * Whether News is open: from the newspaper beside the chat list's search or the main menu. Of its own, so that
 * opening it from elsewhere does not pull the island's module in.
 */
const [isNewsOpen, setNewsOpen] = createRoot(() => createSignal(false));

/**
 * The island stays up over a chat while the two change places: a chat opened from News arriving under it, or
 * one going back to it leaving. The empty column it hangs in is not hidden meanwhile, though a chat is open.
 */
const [newsHoldsColumn, setNewsHoldsColumn] = createRoot(() => createSignal(false));

/**
 * A chat opened from the chat list stands over News, which stays open under it and is back once the chat closes:
 * meanwhile the newspaper beside the search shows News as not on screen. A chat opened from News is its own, and
 * covers nothing.
 */
const [isNewsCovered, setNewsCovered] = createRoot(() => createSignal(false));

/**
 * The posts News shows in its tab, as it shows them — without what is searched meanwhile, or the posts said not to be
 * of interest: what a news widget turns through. Undefined until they come.
 */
const [newsPosts, setNewsPosts] = createRoot(() => createSignal<NewsPost[]>());

/** What News opens at, from a news widget: the post the widget showed (its `key` in the feed). */
export type NewsOpening = {
  key: string
};

// * taken by the island as it opens
const [newsOpening, setNewsOpening] = createRoot(() => createSignal<NewsOpening>());

/** Opens News at a post of its tab. */
function openNewsAt(opening: NewsOpening) {
  batch(() => {
    setNewsOpening(opening);
    setNewsOpen(true);
  });
}

export {
  isNewsOpen,
  setNewsOpen,
  newsHoldsColumn,
  setNewsHoldsColumn,
  isNewsCovered,
  setNewsCovered,
  newsPosts,
  setNewsPosts,
  newsOpening,
  setNewsOpening,
  openNewsAt
};
