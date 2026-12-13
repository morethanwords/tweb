export type NewsGrouping<G> = {
  byMessage: Map<string, G>,
  byAlbum: Map<string, G>
};

/**
 * The live feed and disk snapshot must agree on first-seen order, even for hidden posts. Existing posts and
 * albums keep their groups. Other new posts join the item's first known group.
 */
export default function groupNewsItems<M, G>(options: {
  items: M[][],
  grouping: NewsGrouping<G>,
  keyOf: (message: M) => string,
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

export function setNewsGroup<G>(grouping: NewsGrouping<G>, key: string, album: string | undefined, group: G) {
  if(!grouping.byMessage.has(key)) grouping.byMessage.set(key, group);
  if(album !== undefined && !grouping.byAlbum.has(album)) grouping.byAlbum.set(album, group);
}
