import type {ConnectionStatusChange} from '@lib/mtproto/connectionStatus';
import rootScope from '@lib/rootScope';

export default async function getMainConnectionStatus(): Promise<ConnectionStatusChange | undefined> {
  const [baseDcId, connectionStatus] = await Promise.all([
    rootScope.managers.apiManager.getBaseDcId(),
    rootScope.managers.rootScope.getConnectionStatus()
  ]);

  return connectionStatus['NET-' + baseDcId];
}
