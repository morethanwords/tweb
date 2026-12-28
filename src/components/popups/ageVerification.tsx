import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {i18n, LangPackKey} from '@lib/langPack';
import Button from '@components/buttonTsx';
import styles from '@components/popups/ageVerification.module.scss';
import rootScope from '@lib/rootScope';
import {createSignal} from 'solid-js';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export async function showAgeVerificationPopup(options: {
  onVerify: () => void
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const appConfig = await rootScope.managers.apiManager.getAppConfig();
  const [show, setShow] = createSignal(true);

  const textKey: LangPackKey = appConfig.verify_age_country === 'GB' ?
    'AgeVerification.TextGB' :
    'AgeVerification.Text';

  const handleVerify = async() => {
    const bot = await rootScope.managers.appUsersManager.resolveUserByUsername(
      appConfig.verify_age_bot_username ?? 'TelegramAge'
    );
    if(!bot) return false;
    setShow(false);
    hotReloadGuard.appImManager.openWebApp({
      botId: bot.id,
      main: true,
      noConfirmation: true,
      forcePopup: true,
      onAgeVerified: options.onVerify
    });
  };

  createPopup(() => (
    <PopupElement
      managers={managers}
      class={styles.popup}
      closable
      show={show()}
      old
    >
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title title="AgeVerification.Title" />
      </PopupElement.Header>
      <PopupElement.Body>
        <div class={styles.text}>
          {i18n(textKey)}
        </div>
      </PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton langKey="AgeVerification.Action" callback={handleVerify} />
      </PopupElement.Footer>
    </PopupElement>
  ));
}
