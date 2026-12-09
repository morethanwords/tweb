/*
 * Inlined into index.html's head (scripts/inline-scripts-plugin.ts): the last theme's background and colour scheme,
 * before anything is painted - a dark theme opens without a white frame; the app's theme takes over as it loads. Both
 * are the app's from its first theme on: the variable is set again, the meta changed.
 */

import {readBootTheme} from '@helpers/bootTheme';

try {
  const theme = readBootTheme();
  const background = theme?.colors?.background;
  if(background) {
    document.documentElement.style.setProperty('--body-background-color', background);
    document.querySelector('meta[name="color-scheme"]').setAttribute('content', theme.scheme);
    const themeColor = theme.colors.themeColor;
    themeColor && document.querySelector('meta[name="theme-color"]').setAttribute('content', themeColor);
  }
} catch(err) {}
