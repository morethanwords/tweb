import type {AppMessagesManager} from '@appManagers/appMessagesManager';

export function stubModifyMessage(manager: AppMessagesManager) {
  return vi.spyOn(manager, 'modifyMessage').mockImplementation((target: any, callback: any) => callback(target) || target);
}
