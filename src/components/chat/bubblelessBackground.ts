import type {WallPaper} from '@layer';
import themeController from '@helpers/themeController';
import customProperties from '@helpers/dom/customProperties';
import {hexToRgb, rgbIntToHex} from '@helpers/color';
import makeColorWallPaper from '@helpers/makeColorWallPaper';
import cacheCallback from '@helpers/cacheCallback';

/**
 * The plain page a bubble-free chat (`Chat.isBubbleless`) stands on, as its wallpaper: the column's background is
 * shared by every chat and drawn around the chat's card too, so the page has to be the background itself rather than a
 * fill of the chat. iOS's softer page: white → F9F9FB, black → 141415 (`bubblelessPageColor`); a theme of a colour of
 * its own keeps its background (Tinted's, which its accent makes).
 */
const PAGE_COLORS: {[theme in 'day' | 'night']: number} = {
  day: 0xf9f9fb,
  night: 0x141415
};

// * one object per colour: the background is not drawn again for the same wallpaper (`setBackground` compares them)
const getColorWallPaper = cacheCallback(makeColorWallPaper);

function getPageColor() {
  if(themeController.getTheme()?.name === 'tinted') {
    // * the background as the theme was applied, of its accent (`applyAppColor` keeps it with a night theme's colours)
    const background = customProperties.getProperty('background-color', true);
    if(background?.[0] === '#') {
      const [r, g, b] = hexToRgb(background);
      return (r << 16) | (g << 8) | b;
    }
  }

  return themeController.isNight() ? PAGE_COLORS.night : PAGE_COLORS.day;
}

export default function getBubblelessWallPaper(chatElement: HTMLElement): WallPaper.wallPaperNoFile {
  const color = getPageColor();

  // * what an incoming message's parts painted in its bubble's colour take instead, standing on the page: the rings
  // * that cut overlapping avatars apart, a photo's hairline, a checklist's rows (`.chat.is-bubbleless`); asked for
  // * whenever the page is drawn, a theme switch included (`resolveWallPaper`). The chat's own: elsewhere (News, a chat
  // * drawn after a theme switch) the theme's stands
  chatElement.style.setProperty('--bubbleless-page-color', rgbIntToHex(color));

  return getColorWallPaper(color);
}
