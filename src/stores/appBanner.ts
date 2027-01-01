import HAS_NATIVE_APP_BANNER from '@environment/nativeAppBanner';
import IS_STANDALONE from '@environment/standalone';
import {IS_ANDROID, IS_APPLE_MOBILE} from '@environment/userAgent';
import {useAppSettings} from '@stores/appSettings';

/** In a browser of a phone or a tablet, not in Web K put on its home screen */
export const CAN_SHOW_APP_BANNER = !IS_STANDALONE && (IS_ANDROID || (IS_APPLE_MOBILE && !HAS_NATIVE_APP_BANNER));

const [appSettings, setAppSettings] = useAppSettings();

export const isAppBannerShown = () => CAN_SHOW_APP_BANNER && !appSettings.appBannerClosed;
export const closeAppBanner = () => setAppSettings('appBannerClosed', true);
