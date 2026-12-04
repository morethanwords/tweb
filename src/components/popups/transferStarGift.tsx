import wrapStarsAmount from '@components/wrappers/starsAmount';
import type {MyStarGift} from '@appManagers/appGiftsManager';
import deferredPromise from '@helpers/cancellablePromise';
import rootScope from '@lib/rootScope';
import {createPaymentPopup} from '@components/popups/payment';
import showPickUserPopup from '@components/popups/pickUser';
import confirmationPopup from '@components/confirmationPopup';
import {numberThousandSplitterForStars} from '@helpers/number/numberThousandSplitter';
import {MessageAction, StarGift} from '@layer';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import formatDuration from '@helpers/formatDuration';
import RowTsx from '@components/rowTsx';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import {passwordPopup} from '@components/popups/password';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import {createMemo, createSignal} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';

import styles from '@components/popups/transferStarGift.module.scss'
import I18n, {i18n} from '@lib/langPack';
import {StarGiftTransferPreview} from '@components/stargifts/transferPreview';
import {I18nTsx} from '@helpers/solid/i18n';
import MediaHeader from '@components/mediaHeader';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import Table, {TableRow} from '@components/table';
import {GiftAttributeValue} from '@components/stargifts/giftAttributeValue';
import paymentsWrapCurrencyAmount, {formatNanoton} from '@helpers/paymentsWrapCurrencyAmount';
import {FloatingStarsBalance} from '@components/popups/floatingStarsBalance';
import {doubleAppWindowFrame} from '@helpers/appWindow';
import {useAppConfig} from '@stores/appState';
import bigInt from 'big-integer';
import {STARS_CURRENCY, TON_CURRENCY} from '@appManagers/constants';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {getServerTime} from '@stores/serverTime';

export function transferStarGiftConfirmationPopup(options: {
  gift: MyStarGift,
  recipient: PeerId,
  fromOffer?: MessageAction.messageActionStarGiftPurchaseOffer
  handleSubmit: () => MaybePromise<void>
  handleCancel?: () => MaybePromise<void>
}) {
  const appConfig = useAppConfig()
  const [show, setShow] = createSignal(false);
  const isFreeTransfer = !options.fromOffer && Number(options.gift.saved?.transfer_stars ?? '0') === 0
  let submitted = false

  const tableContent = createMemo(() => {
    const {gift: {raw: gift, collectibleAttributes}} = options
    if(gift._ !== 'starGiftUnique') return []

    const rows: TableRow[] = [
      ['StarGiftModel', (
        <GiftAttributeValue
          name={collectibleAttributes.model.name}
          rarity={collectibleAttributes.model.rarity}
        />
      )],
      ['StarGiftBackdrop', (
        <GiftAttributeValue
          name={collectibleAttributes.backdrop.name}
          rarity={collectibleAttributes.backdrop.rarity}
        />
      )],
      ['StarGiftPattern', (
        <GiftAttributeValue
          name={collectibleAttributes.pattern.name}
          rarity={collectibleAttributes.pattern.rarity}
        />
      )]
    ];

    if(gift.value_amount) {
      rows.push([
        'StarGiftValue',
        // stars and TON come back as a styled element, so the value cannot be built by interpolation
        <>~{paymentsWrapCurrencyAmount(gift.value_amount, gift.value_currency)}</>
      ]);
    }

    return rows
  })

  const popupText = () => {
    if(options.fromOffer) {
      const amount = wrapStarsAmount(options.fromOffer.price);
      let amountAfterComission: HTMLElement
      if(options.fromOffer.price._ === 'starsTonAmount') {
        const commission = appConfig.ton_stargift_resale_commission_permille;
        const nanotonAfter = bigInt(options.fromOffer.price.amount as number).multiply(commission).divide(1000).toString()
        amountAfterComission = i18n('SuggestedPosts.TONAmount', [formatNanoton(nanotonAfter, 2)])
      } else {
        const commission = appConfig.stars_stargift_resale_commission_permille;
        amountAfterComission = i18n('Stars', [numberThousandSplitterForStars(Math.floor(
          Number(options.fromOffer.price.amount) * (commission / 1000))
        )])
      }

      return (
        <MediaHeader.Subtitle>
          <I18nTsx
            key="StarGiftOffer.AcceptOfferText"
            args={[
              getCollectibleName(options.gift.raw as StarGift.starGiftUnique),
              <PeerTitleTsx peerId={options.recipient} onlyFirstName />,
              amount,
              amountAfterComission
            ]}
          />
        </MediaHeader.Subtitle>
      )
    }

    return (
      <MediaHeader.Subtitle>
        <I18nTsx
          key={isFreeTransfer ? 'StarGiftConfirmFreeTransferText' : 'StarGiftConfirmTransferPopupText'}
          args={[
            getCollectibleName(options.gift.raw as StarGift.starGiftUnique),
            <PeerTitleTsx peerId={options.recipient} onlyFirstName />,
            i18n('Stars', [numberThousandSplitterForStars(options.gift.saved.transfer_stars)])
          ]}
        />
      </MediaHeader.Subtitle>
    )
  }

  const submitButtonText = () => {
    if(options.fromOffer) {
      const ton = options.fromOffer.price._ === 'starsTonAmount'

      return (
        <I18nTsx
          key="StarGiftOffer.AcceptOfferButton"
          args={[
            paymentsWrapCurrencyAmount(options.fromOffer.price.amount, ton ? TON_CURRENCY : STARS_CURRENCY)
          ]}
        />
      );
    }

    if(isFreeTransfer) return <I18nTsx key="StarGiftTransferFull" />

    return (
      <I18nTsx
        key="StarGiftTransferFullFor"
        args={[paymentsWrapCurrencyAmount(options.gift.saved.transfer_stars, STARS_CURRENCY)]}
      />
    )
  }

  createPopup(() => {
    doubleAppWindowFrame().then(() => setShow(true));
    return (
      <PopupElement
        class={styles.popup}
        containerClass={styles.popupContainer}
        containerProps={{'aria-label': I18n.format('StarGiftTransfer', true)}}
        show={show()}
        onClose={() => {
          if(!submitted) {
            options.handleCancel?.()
          }
        }}
        old
      >
        <FloatingStarsBalance class={styles.starsBalance} />
        <PopupElement.Body>
          <StarGiftTransferPreview
            class={styles.graph}
            gift={options.gift}
            recipient={options.recipient}
          />

          {popupText()}

          <div class={styles.table}>
            <Table content={tableContent()} />
          </div>
        </PopupElement.Body>
        <PopupElement.Buttons class={styles.buttons}>
          <PopupElement.Button callback={() => {
            submitted = true
            return options.handleSubmit()
          }}>
            {submitButtonText()}
          </PopupElement.Button>
          <PopupElement.Button cancel callback={() => {
            submitted = true
            options.handleCancel?.()
          }}>
            <I18nTsx key="Cancel" />
          </PopupElement.Button>
        </PopupElement.Buttons>
      </PopupElement>
    )
  })
}

// * the gift can be transferred in `seconds`, and not before
function toastTransferLater(seconds: number) {
  toastNew({
    langPackKey: 'StarGiftTransferCooldown',
    langPackArguments: [wrapFormattedDuration(formatDuration(seconds, 2))]
  });
}

export default function transferStarGift(gift: MyStarGift, toPeerId?: PeerId): Promise<boolean> {
  const {saved, input} = gift;
  const raw = gift.raw as StarGift.starGiftUnique;

  const now = getServerTime();
  if(saved.can_transfer_at !== undefined && saved.can_transfer_at > now) {
    toastTransferLater(saved.can_transfer_at - now);
    return Promise.resolve(false);
  }

  const deferred = deferredPromise<boolean>();
  let peerSelectorResolved = false;
  async function handleSelection(peerId: PeerId | 'fragment') {
    if(peerSelectorResolved) return;
    peerSelectorResolved = true;

    if(peerId === 'fragment') {
      try {
        await confirmationPopup({
          titleLangKey: 'StarGiftFragmentTransferTitle',
          descriptionLangKey: 'StarGiftFragmentTransferText',
          descriptionLangArgs: [getCollectibleName(raw)],
          button: {
            langKey: 'StarGiftFragmentTransferConfirm'
          }
        })

        const url = await passwordPopup({
          titleLangKey: 'PleaseEnterCurrentPassword',
          descriptionLangKey: 'StarGiftFragmentTransferPassword',
          descriptionLangArgs: [getCollectibleName(raw)],
          button: {
            langKey: 'Confirm'
          },
          callback: (password) => rootScope.managers.appGiftsManager.getGiftWithdrawalUrl(input, password)
        })

        safeWindowOpen(url.url);

        deferred.resolve(true);
      } catch(e) {
        deferred.resolve(false);
      }
      return
    }

    transferStarGiftConfirmationPopup({
      gift,
      recipient: peerId,
      handleSubmit: async() => {
        const managers = bindManagersToSession(rootScope.managers);
        const inputPeer = await managers.appPeersManager.getInputPeerById(peerId);

        if(Number(saved?.transfer_stars ?? '0') === 0) {
          try {
            await managers.appGiftsManager.transferStarGift(gift.input, peerId, gift.ownerId);
          } catch(err) {
            // * said, and the form stays for another try (a refused button keeps it): unsaid, nothing seemed to happen. Too
            // * early by the server's clock, it says when, as tdesktop does (STARGIFT_TRANSFER_TOO_EARLY_<seconds>) - on
            // * the account that asked, as toastError does
            const tooEarly = (err as ApiError).type?.match(/^STARGIFT_TRANSFER_TOO_EARLY_(\d+)$/);
            if(!tooEarly) toastError(err as ApiError, 'transfer gift error', managers);
            else if(!isSessionLeaving(getManagersSession(managers))) toastTransferLater(+tooEarly[1]);
            throw err;
          }

          deferred.resolve(true)
        } else {
          const popup = await createPaymentPopup({
            inputInvoice: {
              _: 'inputInvoiceStarGiftTransfer',
              stargift: gift.input,
              to_id: inputPeer
            },
            noShowIfStars: true
          });

          popup.addEventListener('finish', (result) => {
            if(result === 'paid') {
              if(gift.ownerId !== undefined) {
                rootScope.dispatchEvent('star_gift_list_update', {peerId: gift.ownerId});
              }
              rootScope.dispatchEvent('star_gift_list_update', {peerId});
              deferred.resolve(true);
            } else {
              deferred.resolve(false);
            }
          });
        }
      },
      handleCancel: () => deferred.resolve(false)
    })
  }

  if(toPeerId) {
    handleSelection(toPeerId);
    return deferred;
  }

  const isOwnedByChannel = gift.ownerId && gift.ownerId.isAnyChat();

  const popup = showPickUserPopup({
    placeholder: 'StarGiftTransferTo',
    onSelect: ([{peerId}]) => handleSelection(peerId),
    exceptSelf: !isOwnedByChannel,
    selfPresence: 'StarGiftTransferToMyself',
    filterPeerTypeBy: ['isRegularUser', 'isBroadcast'],
    titleLangKey: 'StarGiftTransferTo',
    onClose: () => {
      if(!peerSelectorResolved) {
        deferred.resolve(false);
      }
    }
  });

  if(saved.can_export_at !== undefined && saved.can_export_at < now) {
    const fragmentRow = wrapSolidComponent(() => (
      <RowTsx clickable={() => {
        handleSelection('fragment');
        popup.hide();
      }}>
        <RowTsx.Icon icon="ton" />
        <RowTsx.Title>{i18n('StarGiftFragmentTransferItem')}</RowTsx.Title>
      </RowTsx>
    ), popup.middleware);
    popup.selector.list.before(fragmentRow);
  }

  return deferred;
}
