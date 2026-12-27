import {isObjectURL} from '@helpers/objectUrlUtils';
import getMainConnectionStatus from '@helpers/getMainConnectionStatus';
import {ConnectionStatus} from '@lib/mtproto/connectionStatus';

const MEDIA_ERR_NETWORK = 2;
const MEDIA_ERR_SRC_NOT_SUPPORTED = 4;

/**
 * Whether a media failed for want of a connection, not because the browser cannot play it. A media whose very first part
 * was refused has the code of an unsupported one (or none, its source already dropped by `handleVideoLeak`): the
 * connection tells them apart then
 */
export default async function isMediaNetworkError(error: MediaError | null, url: string) {
  if(isObjectURL(url)) {
    return false;
  }

  if(error && error.code !== MEDIA_ERR_SRC_NOT_SUPPORTED) {
    return error.code === MEDIA_ERR_NETWORK;
  }

  return (await getMainConnectionStatus())?.status !== ConnectionStatus.Connected;
}
