import {describe, expect, it} from 'vitest';
import getStickerSetType from '@lib/appManagers/utils/stickers/getStickerSetType';
import makeStickerSet from '@/tests/mocks/stickerSet';

const set = (pFlags: Record<string, true>) => makeStickerSet('1', {pFlags});

// * a set the user adds reaches every list of sets as `stickers_installed`: the stickers panel and the
// * settings' list of sticker sets take only the sets of stickers, the emoji panel only the packs of emoji
describe('the list a set belongs to', () => {
  it('a pack of custom emoji is the emoji list\'s, not the stickers\'', () => {
    expect(getStickerSetType(set({emojis: true}))).toBe('emojis');
    expect(getStickerSetType(set({emojis: true, text_color: true}))).toBe('emojis');
  });

  it('a set of masks is the masks\' list\'s', () => {
    expect(getStickerSetType(set({masks: true}))).toBe('masks');
  });

  it('any other set is of stickers, official or archived alike', () => {
    expect(getStickerSetType(set({}))).toBe('stickers');
    expect(getStickerSetType(set({official: true, archived: true}))).toBe('stickers');
  });

  it('reads an update about one of the lists the same way', () => {
    expect(getStickerSetType({pFlags: {emojis: true}})).toBe('emojis');
    expect(getStickerSetType({pFlags: {masks: true}})).toBe('masks');
    expect(getStickerSetType({pFlags: {}})).toBe('stickers');
  });
});
