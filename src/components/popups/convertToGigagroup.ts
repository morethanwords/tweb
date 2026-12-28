import createDescriptionFeatures from '@components/popups/descriptionFeatures';
import rootScope from '@lib/rootScope';
import confirmationPopup from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default async function showConvertToGigagroupPopup(chatId: ChatId) {
  const managers = bindManagersToSession(rootScope.managers);
  const features = createDescriptionFeatures([
    'BroadcastGroupConvertFeature1',
    'BroadcastGroupConvertFeature2',
    'BroadcastGroupConvertFeature3'
  ]);

  try {
    await confirmationPopup({
      titleLangKey: 'BroadcastGroupConvertTitle',
      description: features,
      button: {langKey: 'BroadcastGroupConvertAction'}
    });
  } catch(_) {
    return;
  }

  try {
    await confirmationPopup({
      titleLangKey: 'BroadcastGroupConvertWarningTitle',
      descriptionLangKey: 'BroadcastGroupConvertWarning',
      button: {langKey: 'BroadcastGroupConvertAction', isDanger: true}
    });
  } catch(_) {
    return;
  }

  try {
    const config = await managers.apiManager.getConfig();
    await managers.appChatsManager.convertToGigagroup(chatId);
    toastNew({langPackKey: 'BroadcastGroupConvertDone', langPackArguments: [config.megagroup_size_max]});
  } catch(err) {
    toastError(err as ApiError, 'convert to gigagroup error', managers);
  }
}
