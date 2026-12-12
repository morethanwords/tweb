// https://core.telegram.org/cdn#restrictions-on-uploadgetfile-and-uploadgetcdnfile-parameters

const STREAM_CHUNK_MULTIPLIER = 4096;
const STREAM_FRAGMENT_SIZE = 1024 * 1024;

export type StreamFetchingRange = {
  offset: number;
  limit: number;
};

export function splitRangeForGettingFileParts(lowerBound: number, upperBound: number) {
  const lowerBoundChunkStart = Math.floor(lowerBound / STREAM_CHUNK_MULTIPLIER) * STREAM_CHUNK_MULTIPLIER;
  const upperBoundNextChunkStart = (Math.floor(upperBound / STREAM_CHUNK_MULTIPLIER) + 1) * STREAM_CHUNK_MULTIPLIER;

  const lowerBoundFragmentStart = Math.floor(lowerBound / STREAM_FRAGMENT_SIZE) * STREAM_FRAGMENT_SIZE;
  const lowerBoundNextFragmentStart = (Math.floor(lowerBound / STREAM_FRAGMENT_SIZE) + 1) * STREAM_FRAGMENT_SIZE;

  const upperBoundInThisFragment = Math.min(lowerBoundNextFragmentStart, upperBoundNextChunkStart);
  const diff = upperBoundInThisFragment - lowerBoundChunkStart;
  const limitForFirstPart = snapLimit(diff);

  const alignedLowerBound = Math.max(upperBoundInThisFragment - limitForFirstPart, lowerBoundFragmentStart);

  const ranges: StreamFetchingRange[] = [
    {
      offset: alignedLowerBound,
      limit: limitForFirstPart
    }
  ];

  let currentOffset = lowerBoundNextFragmentStart;
  while(currentOffset < upperBound) {
    const nextFragmentStart = (Math.floor(currentOffset / STREAM_FRAGMENT_SIZE) + 1) * STREAM_FRAGMENT_SIZE;
    if(nextFragmentStart > upperBound) break;

    ranges.push({
      offset: currentOffset,
      limit: STREAM_FRAGMENT_SIZE
    });
    currentOffset += STREAM_FRAGMENT_SIZE;
  }

  if(currentOffset <= upperBound) {
    const diff = upperBound - currentOffset + 1;
    const limitForLastPart = snapLimit(diff);

    ranges.push({
      offset: currentOffset,
      limit: limitForLastPart
    });
  }

  const lastRange = ranges[ranges.length - 1];
  const alignedUpperBound = lastRange.offset + lastRange.limit - 1;

  return {
    alignedLowerBound,
    alignedUpperBound,
    ranges
  };
}

function snapLimit(limit: number) {
  return Math.max(2 ** Math.ceil(Math.log2(limit)), STREAM_CHUNK_MULTIPLIER); // limit must be power of 2, minimum 4096
}
