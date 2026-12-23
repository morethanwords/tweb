import {batch, createRoot, createSignal} from 'solid-js';
import type {NewsPost} from '@components/news/feed';

/** Keep these signals separate so opening News doesn't pull in the feed UI. */
const [isNewsOpen, setNewsOpen] = createRoot(() => createSignal(false));

const [newsHoldsColumn, setNewsHoldsColumn] = createRoot(() => createSignal(false));

/** Only an unrelated chat covers News. Chats opened from News have their own return transition. */
const [isNewsCovered, setNewsCovered] = createRoot(() => createSignal(false));

/** Widgets use the selected tab's posts, excluding dismissals and temporary search results. */
const [newsPosts, setNewsPosts] = createRoot(() => createSignal<NewsPost[]>());

export type NewsOpening = {
  key: string
};

const [newsOpening, setNewsOpening] = createRoot(() => createSignal<NewsOpening>());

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
