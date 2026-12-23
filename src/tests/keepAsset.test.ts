import {readdirSync} from 'fs';
import {resolve} from 'path';
import {TINYASR_FRAME_DOCUMENT} from '@lib/dictation/tinyasr/engineFrameDocument';
// @ts-ignore - the release script's CommonJS helper
import keepAsset from '../../keepAsset.js';

describe('keepAsset', () => {
  test('keeps the frame documents no build emits', () => {
    const publicFiles = readdirSync(resolve(__dirname, '../../public'));
    for(const document of ['embed.html', TINYASR_FRAME_DOCUMENT]) {
      expect(publicFiles).toContain(document);
      expect(keepAsset(document)).toBe(true);
    }
  });

  test('lets a stale bundle file go', () => {
    expect(keepAsset('index-0123abcd.js')).toBe(false);
  });
});
