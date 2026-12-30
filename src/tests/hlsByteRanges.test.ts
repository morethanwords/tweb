import bufferConcats from '@helpers/bytes/bufferConcats';
import bytesCmp from '@helpers/bytes/bytesCmp';
import {splitRangeForGettingFileParts} from '@lib/hls/splitRangeForGettingFileParts';
import seededBytes from '@/tests/helpers/seededBytes';

const BLOCK = 4096;
const MIB = 1024 * 1024;
const FILE_SIZE = 4 * MIB + 37;
const requests = [
  [0, 0],
  [BLOCK, BLOCK],
  [1, 2 * BLOCK],
  [MIB - 3 * BLOCK + 1, MIB - 1],
  [MIB - 1, MIB],
  [MIB - 1, MIB + BLOCK],
  [MIB, 2 * MIB - 1],
  [MIB - 1, 3 * MIB],
  [3 * MIB - 17, FILE_SIZE - 1]
];

describe('splitRangeForGettingFileParts', () => {
  // https://core.telegram.org/cdn#restrictions-on-uploadgetfile-and-uploadgetcdnfile-parameters
  test('each upload.getFile request without precise is aligned and stays in one MiB', () => {
    for(const [first, last] of requests) {
      const {ranges} = splitRangeForGettingFileParts(first, last);
      for(const {offset, limit} of ranges) {
        const part = `bytes=${first}-${last} offset=${offset} limit=${limit}`;
        expect(offset, part).toBeGreaterThanOrEqual(0);
        expect(offset % BLOCK, part).toBe(0);
        expect(limit, part).toBeGreaterThan(0);
        expect(limit % BLOCK, part).toBe(0);
        expect(MIB % limit, part).toBe(0);
        expect(offset % MIB + limit, part).toBeLessThanOrEqual(MIB);
      }
    }
  });

  // RFC 9110 §14.1.2 includes both endpoints. onHlsStreamFetch trims once after concatenation.
  test('the joined parts yield exactly the requested bytes after trimming', () => {
    const file = seededBytes(FILE_SIZE, 0x484C53);

    for(const [first, last] of requests) {
      const {ranges, alignedLowerBound} = splitRangeForGettingFileParts(first, last);
      const parts = ranges.map(({offset, limit}) => file.subarray(offset, offset + limit));
      const body = bufferConcats(...parts).subarray(first - alignedLowerBound, last - alignedLowerBound + 1);
      expect(bytesCmp(body, file.subarray(first, last + 1)), `bytes=${first}-${last}`).toBe(true);
    }
  });
});
