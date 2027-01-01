import {IS_APPLE_MOBILE, USER_AGENT} from '@environment/userAgent';

/**
 * Safari of an iPhone and an iPad shows a banner of the Telegram app by itself (`apple-itunes-app` in index.html). The
 * other browsers of iOS, which put a name of their own in the user agent, do not
 */
const HAS_NATIVE_APP_BANNER = IS_APPLE_MOBILE && /\) Version\/\S+ (?:Mobile\/\S+ )?Safari\/\S+$/.test(USER_AGENT ?? '');
export default HAS_NATIVE_APP_BANNER;
