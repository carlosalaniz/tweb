
import {readBootTheme} from '@helpers/bootTheme';

try {
  const theme = readBootTheme();
  const colors = theme?.colors;
  if(colors?.background) {
    document.documentElement.style.setProperty('--body-background-color', colors.background);
    if(theme?.scheme) {
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme.scheme);
    }
    const themeColor = colors.themeColor;
    themeColor && document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor);
  }
} catch(err) {}
