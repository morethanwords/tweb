import type {WallPaper} from '@layer';

/** A wallpaper of one solid colour (an RGB integer), with no file: what a colour picked for the background is */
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
