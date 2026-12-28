/** The hashtag, with its `#`, if the query is one hashtag and nothing else. */
export default function getHashtagQuery(query: string | undefined) {
  return query?.trim().match(/^#\S+$/)?.[0];
}
