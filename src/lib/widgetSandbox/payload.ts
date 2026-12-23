import type {MessageMedia} from '@layer';
import apiManagerProxy from '@lib/apiManagerProxy';

const ENABLED_STORAGE_KEY = 'tweb-widgets';

function isWidgetRenderingEnabledHere() {
  try {
    return localStorage.getItem(ENABLED_STORAGE_KEY) !== '0';
  } catch{
    return true;
  }
}

const isWidgetRenderingEnabledBy = (appConfig: MTAppConfig) => !appConfig?.web_widgets_disabled && isWidgetRenderingEnabledHere();

export function isWidgetRenderingEnabled() {
  const appConfig = apiManagerProxy.getAppConfig();
  return isWidgetRenderingEnabledBy(appConfig instanceof Promise ? undefined : appConfig);
}

export function whenWidgetRenderingEnabled(): MaybePromise<boolean> {
  const appConfig = apiManagerProxy.getAppConfig();
  if(appConfig instanceof Promise) {
    return appConfig.then(isWidgetRenderingEnabledBy, () => isWidgetRenderingEnabledHere());
  }

  return isWidgetRenderingEnabledBy(appConfig);
}

export function getWidgetSource(media: Pick<MessageMedia.messageMediaWidget, 'payload'>) {
  // The payload is RFC 1950 zlib. gzipUncompress detects the format from the header.
  return apiManagerProxy.invokeCrypto('gzipUncompress', media.payload, true) as Promise<string>;
}
