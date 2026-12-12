import {createSignal} from 'solid-js';
import {FragmentCollectibleInfo} from '@layer';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import MediaHeader from '@components/mediaHeader';
import LottieAnimation from '@components/lottieAnimation';
import SelectorSearch from '@components/selectorSearch';
import A11yButton from '@components/a11yButton';
import formatUserPhone from '@components/wrappers/formatUserPhone';
import {I18nTsx} from '@helpers/solid/i18n';
import {copyPhoneNumber, copyTmeLink, copyUsername} from '@helpers/copyContact';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import {formatFullSentTime} from '@helpers/date';
import {getMiddleware} from '@helpers/middleware';
import classNames from '@helpers/string/classNames';
import lottieLoader from '@lib/lottie/lottieLoader';
import rootScope from '@lib/rootScope';
import iconStyles from '@components/featureDetailsIconSticker.module.scss';
import styles from '@components/popups/collectibleInfo.module.scss';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type Collectible = {username: string, phone?: never} | {phone: string, username?: never};

function wrapAmount(amount: string | number, currency: string) {
  try {
    return paymentsWrapCurrencyAmount(amount, currency);
  } catch(err) {
    return `${amount} ${currency}`;
  }
}

let resolving: string;

/**
 * Who owns a collectible and when and for how much it was bought, as tdesktop's CollectibleInfoBox.
 * `onFail` runs when the server knows of no such collectible (or the request fails) — the caller
 * falls back to what a click on the entity does otherwise.
 */
export default async function showCollectibleInfoPopup(options: Collectible & {
  peerId: PeerId,
  onFail?: () => void
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const {peerId, username, phone} = options;
  const key = username ? '@' + username : '+' + phone;
  if(resolving === key) {
    return;
  }

  resolving = key;
  let info: FragmentCollectibleInfo;
  try {
    info = await rootScope.managers.appProfileManager.getCollectibleInfo(username ? {
      _: 'inputCollectibleUsername',
      username
    } : {
      _: 'inputCollectiblePhone',
      phone: '+' + phone
    });
  } catch(err) {
    options.onFail?.();
    return;
  } finally {
    resolving = undefined;
  }

  const middlewareHelper = getMiddleware();
  const owner = SelectorSearch.renderEntity({
    key: peerId,
    middleware: middlewareHelper.get(),
    avatarSize: 30,
    meAsSaved: false
  });
  owner.element.classList.add(styles.owner);
  await Promise.all(owner.promises);

  const formatted = username ? '@' + username : formatUserPhone(phone);
  const copy = (link: boolean) => {
    if(phone) copyPhoneNumber(formatted);
    else if(link) copyTmeLink(username);
    else copyUsername(username);
  };

  const fiat = info.amount && info.currency ? wrapAmount(info.amount, info.currency) : undefined;
  const [show, setShow] = createSignal(false);

  createPopup(() => {
    const icon = (
      <div class={classNames(iconStyles.Container, styles.icon)}>
        <LottieAnimation
          lottieLoader={lottieLoader}
          name={phone ? 'collectible_phone' : 'collectible_username'}
          size={64}
          restartOnClick
          lottieOptions={{color: [255, 255, 255]}}
          onPromise={(promise) => promise.then(() => setShow(true), () => setShow(true))}
        />
      </div>
    );

    return (
      <PopupElement
        managers={managers}
        class={styles.popup}
        show={show()}
        onCloseAfterTimeout={() => middlewareHelper.destroy()}
        old
      >
        <PopupElement.Header floating>
          <PopupElement.CloseButton />
        </PopupElement.Header>
        <PopupElement.Body class={styles.body}>
          <MediaHeader class={styles.header}>
            <MediaHeader.Sticker size={72} element={icon} />
            <MediaHeader.Title size={20}>
              <I18nTsx
                key={phone ? 'FragmentPhoneTitle' : 'FragmentUsernameTitle'}
                args={[
                  <A11yButton as="a" class={styles.entity} dir="ltr" onClick={() => copy(false)}>
                    {formatted}
                  </A11yButton>
                ]}
              />
            </MediaHeader.Title>
            {owner.element}
            <MediaHeader.Subtitle>
              <I18nTsx
                key={phone ? 'FragmentPhoneMessage' : 'FragmentUsernameMessage'}
                // one node per argument: the args are flattened, so a fragment would shift the rest
                args={[
                  <span>{formatFullSentTime(info.purchase_date, false, true)}</span>,
                  wrapAmount(info.crypto_amount, info.crypto_currency),
                  fiat ? <span>({fiat})</span> : ''
                ]}
              />
            </MediaHeader.Subtitle>
          </MediaHeader>
        </PopupElement.Body>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            langKey="FragmentUsernameOpen"
            callback={() => {
              safeWindowOpen(info.url);
              return false;
            }}
          />
          <PopupElement.FooterButton
            langKey={phone ? 'Text.CopyLabel_PhoneNumber' : 'CopyLink'}
            color="secondary"
            callback={() => {
              copy(true);
              return false;
            }}
          />
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
