import type {WallPaper} from '@layer';

export default function makeColorWallPaper(color: number): WallPaper.wallPaperNoFile {
  return {
    _: 'wallPaperNoFile',
    id: 0,
    pFlags: {},
    settings: {
      _: 'wallPaperSettings',
      pFlags: {},
      background_color: color
    }
  };
}
