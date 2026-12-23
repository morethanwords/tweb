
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
