/**
 * Where a post of News goes among the cards: the group it is one card with, of the groups made so far. Kept as the
 * posts come, item after item, page after page — by the feed, and by what keeps For you on this device
 * (`appNewsManager`), which groups what it keeps the same way, so For you shown again after a restart has the cards it
 * had.
 */
export type NewsGrouping<G> = {
  /** the group each post is in, by its full mid */
  byMessage: Map<string, G>,
  /** the group each album is in, by its key (`getNewsAlbumKey`) */
  byAlbum: Map<string, G>
};

/**
 * Items of posts put into groups, in the order given (For you's items, a batch after another; Added's posts, each an
 * item of its own). A post stays in the group it came in first, wherever it comes again — shown or not, a card of it
 * is where it came first. An album's parts are one group, wherever they come: a part goes to its album's. The rest of
 * an item's new posts go with the group of the first of its posts (or its albums) met before; with none, they make a
 * group of their own, made by that item (`make`, by its index). Every new post is told to its group (`add`), in order.
 */
export default function groupNewsItems<M, G>(options: {
  items: M[][],
  grouping: NewsGrouping<G>,
  /** a post's full mid */
  keyOf: (message: M) => string,
  /** a post's album's key, none for a post of no album */
  albumOf: (message: M) => string | undefined,
  make: (index: number) => G,
  add: (group: G, message: M) => void
}) {
  const {byMessage, byAlbum} = options.grouping;
  const albumGroup = (message: M) => {
    const album = options.albumOf(message);
    return album === undefined ? undefined : byAlbum.get(album);
  };

  options.items.forEach((messages, index) => {
    let group = messages.map((message) => byMessage.get(options.keyOf(message)) ?? albumGroup(message)).find(Boolean);
    for(const message of messages) {
      const key = options.keyOf(message);
      if(byMessage.has(key)) {
        continue;
      }

      const into = albumGroup(message) ?? (group ??= options.make(index));
      options.add(into, message);
      setNewsGroup(options.grouping, key, options.albumOf(message), into);
    }
  });
}

/** A post in a group, where it is in none yet: its album's too, where the album is in none yet. */
export function setNewsGroup<G>(grouping: NewsGrouping<G>, key: string, album: string | undefined, group: G) {
  if(!grouping.byMessage.has(key)) grouping.byMessage.set(key, group);
  if(album !== undefined && !grouping.byAlbum.has(album)) grouping.byAlbum.set(album, group);
}
