import type {WallPaper} from '@layer';
import themeController from '@helpers/themeController';
import customProperties from '@helpers/dom/customProperties';
import {hexToRgb, rgbIntToHex} from '@helpers/color';
import makeColorWallPaper from '@helpers/makeColorWallPaper';
import cacheCallback from '@helpers/cacheCallback';

/**
 * The column also paints outside the chat card, so a fill on the chat alone would expose the wallpaper. Use
 * iOS's softer white and black, but preserve tinted themes.
 */
const PAGE_COLORS: {[theme in 'day' | 'night']: number} = {
  day: 0xf9f9fb,
  night: 0x141415
};

// Reuse the wallpaper object so `setBackground` can skip redundant draws.
const getColorWallPaper = cacheCallback(makeColorWallPaper);

function getPageColor() {
  if(themeController.getTheme()?.name === 'tinted') {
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

  chatElement.style.setProperty('--bubbleless-page-color', rgbIntToHex(color));

  return getColorWallPaper(color);
}
