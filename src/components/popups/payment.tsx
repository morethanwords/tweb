// @refresh skip: an edit is not to open a payment under way once more
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {Component, createEffect, createMemo, createRoot, createSignal, For, JSX, Show, Signal} from 'solid-js';
import {Dynamic} from 'solid-js/web';
import {FontFamily, FontFull, FontSize, FontWeightBold} from '@config/font';
import accumulate from '@helpers/array/accumulate';
import {getAppWindow} from '@helpers/appWindow';
import assumeType from '@helpers/assumeType';
import classNames from '@helpers/string/classNames';
import getTextWidth from '@helpers/canvas/getTextWidth';
import {detectUnifiedCardBrand} from '@helpers/cards/cardBrands';
import simulateEvent from '@helpers/dom/dispatchEvent';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import makeError from '@helpers/makeError';
import {makeMediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import safeAssign from '@helpers/object/safeAssign';
import paymentsWrapCurrencyAmount, {getCurrencyData} from '@helpers/paymentsWrapCurrencyAmount';
import ScrollSaver from '@helpers/scrollSaver';
import {AccountTmpPassword, Boost, ChatInvite, DocumentAttribute, InputInvoice, LabeledPrice, Message, MessageAction, MessageMedia, PaymentRequestedInfo, PaymentSavedCredentials, PaymentsPaymentForm, PaymentsPaymentReceipt, PaymentsValidatedRequestedInfo, PostAddress, ShippingOption, StarsSubscription, StarsTransaction, User, WebDocument} from '@layer';
import {i18n, LangPackKey} from '@lib/langPack';
import {NULL_PEER_ID} from '@appManagers/constants';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import rootScope from '@lib/rootScope';
import {useUser} from '@stores/peers';
import {avatarNew} from '@components/avatarNew';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {putPreloader} from '@components/putPreloader';
import Row from '@components/rowTsx';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import wrapPhoto from '@components/wrappers/photo';
import showPaymentCardPopup, {PaymentCardDetails, PaymentCardDetailsResult} from '@components/popups/paymentCard';
import showPaymentCardConfirmationPopup from '@components/popups/paymentCardConfirmation';
import showPaymentMethodsPopup from '@components/popups/paymentMethods';
import showPaymentShippingPopup, {PaymentShippingAddress} from '@components/popups/paymentShipping';
import showPaymentShippingMethodsPopup from '@components/popups/paymentShippingMethods';
import showPaymentVerificationPopup from '@components/popups/paymentVerification';
import paymentErrorLangKey from '@components/popups/paymentErrorLangKey';
import getPaymentCredentials from '@components/popups/paymentCredentials';
import createPressHold from '@helpers/dom/pressHold';
import type {PopupStarsOptions} from '@components/popups/stars';
import showStarsPayPopup from '@components/popups/starsPay';

const USE_NATIVE_SYMBOL = true;
const iconPath = 'assets/img/';
const icons = [
  'amex',
  'card',
  'diners',
  'discover',
  'jcb',
  'mastercard',
  'visa',
  'unionpay',
  'mir',
  'logo'
];

export function getPaymentBrandIconPath(brand?: string) {
  if(!brand || !icons.includes(brand)) {
    return;
  }

  return `${iconPath}${brand}.svg`;
}

export type PaymentsCredentialsToken = {type: 'card', token?: string, id?: string};

export type PopupPaymentResult = 'paid' | 'cancelled' | 'pending' | 'failed';

export type PopupPaymentHandle = {
  addEventListener(name: 'finish', callback: (result: PopupPaymentResult) => void): void,
  /**
   * Takes back a form not shown yet (a checkout whose window closed meanwhile): it never shows, and ends cancelled. One
   * on screen is the payer's: it stays
   */
  cancelIfUnshown(): void
};

export class InputRightNumber {
  public input: HTMLInputElement;

  constructor(public options: {
    fontWeight?: number
  } = {}) {
    const input = this.input = document.createElement('input');
    input.type = 'tel';
    input.classList.add('input-clear');

    const haveToIgnoreEvents = input instanceof HTMLInputElement ? 1 : 2;
    const onSelectionChange = () => {
      if(ignoreNextSelectionChange) {
        --ignoreNextSelectionChange;
        return;
      }

      ignoreNextSelectionChange = haveToIgnoreEvents;
      placeCaretAtEnd(input);
    };

    const onFocus = () => {
      setTimeout(() => {
        ignoreNextSelectionChange = haveToIgnoreEvents;
        placeCaretAtEnd(input);
        getAppWindow().document.addEventListener('selectionchange', onSelectionChange);
      }, 0);
    };

    const onFocusOut = () => {
      input.addEventListener('focus', onFocus, {once: true});
      getAppWindow().document.removeEventListener('selectionchange', onSelectionChange);
    };

    let ignoreNextSelectionChange: number;
    input.addEventListener('focusout', onFocusOut);
    onFocusOut();
  }

  public get value() {
    return this.input.value;
  }

  public set value(value: string) {
    this.input.value = value;
    this.onValue();
  }

  public onValue() {
    if(this.input.ownerDocument.activeElement === this.input) {
      placeCaretAtEnd(this.input);
    }

    this.setWidth();
  }

  public setWidth() {
    const width = getTextWidth(this.value, this.options?.fontWeight ? `${this.options.fontWeight} ${FontSize} ${FontFamily}` : FontFull);
    this.input.style.width = width + 'px';
  }
}

const className = 'payment-item';

type PaymentRowState = {
  title: Signal<JSX.Element>,
  subtitleVisible: Signal<boolean>,
  media: Signal<JSX.Element>,
  hidden: Signal<boolean>
};

const createPaymentRowState = (options: {
  title?: JSX.Element,
  subtitleVisible?: boolean,
  hidden?: boolean
} = {}): PaymentRowState => ({
  title: createSignal<JSX.Element>(options.title || ''),
  subtitleVisible: createSignal(options.subtitleVisible ?? !!options.title),
  media: createSignal<JSX.Element>(),
  hidden: createSignal(!!options.hidden)
});

const PaymentItemPhoto = (props: {photo: WebDocument}) => {
  const boxSize = makeMediaSize(100, 100);
  const sizeAttribute = props.photo.attributes.find(
    (attribute) => attribute._ === 'documentAttributeImageSize'
  ) as DocumentAttribute.documentAttributeImageSize;
  const fittedSize = sizeAttribute && makeMediaSize(sizeAttribute.w, sizeAttribute.h).aspectFitted(boxSize);

  return (
    <div
      class={`${className}-details-photo media-container-contain`}
      style={fittedSize && {width: fittedSize.width + 'px', height: fittedSize.height + 'px'}}
      ref={(container) => wrapPhoto({
        photo: props.photo,
        container,
        boxWidth: boxSize.width,
        boxHeight: boxSize.height,
        size: {_: 'photoSizeEmpty', type: ''}
      })}
    />
  );
};

const PaymentRow = (props: {
  state: PaymentRowState,
  label: LangPackKey,
  labelArgs?: any[],
  icon?: Icon,
  clickable?: (event: MouseEvent) => void,
  class?: string,
  mediaClass?: string
}) => (
  <Row
    class={`${className}-row${props.class ? ' ' + props.class : ''}`}
    classList={{hide: props.state.hidden[0]()}}
    clickable={props.clickable}
    noWrap
  >
    <Show when={props.state.media[0]()} fallback={props.icon && <Row.Icon icon={props.icon} />}>
      {(media) => <Row.Media size="small" class={props.mediaClass}>{media()}</Row.Media>}
    </Show>
    <Row.Title>{props.state.title[0]() || i18n(props.label, props.labelArgs)}</Row.Title>
    <Row.Subtitle class={props.state.subtitleVisible[0]() ? undefined : 'hide'}>
      {i18n(props.label, props.labelArgs)}
    </Row.Subtitle>
  </Row>
);

import {getMiddleware} from '@helpers/middleware';
import {createPaymentHandle} from '@components/popups/paymentHandle';
import ListenerSetter from '@helpers/listenerSetter';
import {ScrollableContextValue} from '@components/scrollable2';
import {onCleanup} from 'solid-js';
import Section from '@components/section';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getServerTime} from '@stores/serverTime';

export type PopupPaymentOptions = {
  message?: Message.message,
  inputInvoice?: InputInvoice,
  paymentForm?: PaymentsPaymentForm | PaymentsPaymentReceipt,
  isReceipt?: boolean,

  isTopUp?: boolean,
  transaction?: StarsTransaction,
  ledgerPeerId?: PeerId,
  paidMedia?: MessageMedia.messageMediaPaidMedia,
  chatInvite?: ChatInvite.chatInvite,
  noPaymentForm?: boolean,
  subscription?: StarsSubscription,
  giftAction?: MessageAction.messageActionGiftStars,
  boost?: Boost,
  giftPeerId?: PeerId,
  noShowIfStars?: boolean,
  purpose?: PopupStarsOptions['purpose'],
  expectedPrice?: {amount: Long, currency: string},
  /**
   * Whether the opener was closed since the press: `noShowIfStars` pays with no window of its own to take it back in, so
   * until the payment is sent the opener's closing does. The form then ends as cancelled
   */
  isCancelled?: () => boolean
};

export default function showPaymentPopup(options: PopupPaymentOptions): PopupPaymentHandle {
  const {handle: emitter, onShow} = createPaymentHandle(() => setShow(false));
  const emitFinish = () => emitter.dispatchEvent('finish', result);
  const middlewareHelper = getMiddleware();
  const middleware = middlewareHelper.get();
  const listenerSetter = new ListenerSetter();
  const inputInvoice = options.inputInvoice;

  const [show, setShow] = createSignal(true);
  const [loading, setLoading] = createSignal(true);
  const [titleKey, setTitleKey] = createSignal<LangPackKey>('PaymentCheckout');
  const [titleSuffix, setTitleSuffix] = createSignal('');
  const [scrollableRef, setScrollableRef] = createSignal<ScrollableContextValue>();
  const [payButton, setPayButton] = createSignal<{
    callback: () => MaybePromise<boolean | void>,
    label: () => JSX.Element
  }>();
  const [payDisabled, setPayDisabled] = createSignal(false);
  let payButtonElement!: HTMLButtonElement;

  let result: PopupPaymentResult = 'cancelled';
  let opened = false;
  // Set the moment the checkout goes away (`destroy` fires `onClose` at once, 250ms before the
  // content is disposed), so nothing awaited across the close carries on afterwards.
  let closed = false;
  const [item, setItem] = createSignal<{
    photo?: WebDocument,
    title: string,
    description: string,
    botPeerId: PeerId
  }>();
  const [Prices, setPrices] = createSignal<Component>();
  const [Rows, setRows] = createSignal<Component>();

  let drawn = false;
  function openPopup() {
    if(opened) return;
    opened = true;

    createPopup(() => {
      onCleanup(() => {
        listenerSetter.removeAll();
        middlewareHelper.destroy();
      });

      return (
        <PopupElement
          class={'popup-payment' + (loading() ? ' is-loading' : '')}
          closable
          show={show()}
          onShow={onShow}
          onClose={() => {
            closed = true;
            emitFinish();
          }}
        >
          <PopupElement.Header>
            <PopupElement.CloseButton />
            <PopupElement.Title>{i18n(titleKey())}{titleSuffix()}</PopupElement.Title>
          </PopupElement.Header>
          <PopupElement.Scrollable contextRef={setScrollableRef}>
            <PopupElement.Body>
              <Show when={item()}>
                {(item) => (
                  <Section>
                    <div class={className}>
                      <div class={`${className}-details`}>
                        <Show when={item().photo}>
                          {(photo) => <PaymentItemPhoto photo={photo()} />}
                        </Show>
                        <div class={`${className}-details-lines`}>
                          <div class={`${className}-details-lines-title`}>{wrapEmojiText(item().title)}</div>
                          <div class={`${className}-details-lines-description`}>{wrapEmojiText(item().description)}</div>
                          <div class={`${className}-details-lines-bot-name`}>
                            <PeerTitleTsx peerId={item().botPeerId} />
                          </div>
                        </div>
                      </div>
                      <Show when={Prices()} keyed>
                        {(Prices) => <Dynamic component={Prices} />}
                      </Show>
                    </div>
                  </Section>
                )}
              </Show>
              <Show when={loading()}>
                <div class={`${className}-preloader-container`}>{putPreloader(undefined, true)}</div>
              </Show>
              <Show when={Rows()} keyed>
                {(Rows) => (
                  <Section>
                    <Dynamic component={Rows} />
                  </Section>
                )}
              </Show>
            </PopupElement.Body>
          </PopupElement.Scrollable>
          <Show when={payButton()}>
            {(button) => (
              <PopupElement.Footer>
                <PopupElement.FooterButton
                  confirm
                  preloader
                  pendingLangKey="PleaseWait"
                  disabled={payDisabled()}
                  callback={button().callback}
                  ref={(element) => payButtonElement = element}
                >
                  {button().label()}
                </PopupElement.FooterButton>
              </PopupElement.Footer>
            )}
          </Show>
        </PopupElement>
      );
    });
    drawn = true;
  }

  async function build() {
    setLoading(true);
    openPopup();

    let confirmed = false;
    const onConfirmed = () => {
      if(confirmed) {
        return;
      }

      result = 'paid';
      confirmed = true;
      hideVerification?.();

      setShow(false);
    };

    const {message} = options;
    const paymentForm = options.paymentForm;
    if(!paymentForm || paymentForm._ === 'payments.paymentFormStarGift') {
      throw new Error('not implemented');
    }

    if(message) {
      listenerSetter.add(rootScope)('payment_sent', ({peerId, mid}) => {
        if(message.peerId === peerId && message.mid === mid) {
          onConfirmed();
        }
      });
    }

    const mediaInvoice = message?.media as MessageMedia.messageMediaInvoice;
    const isReceipt = options.isReceipt ??
      (
        mediaInvoice ?
          !!mediaInvoice.receipt_msg_id || mediaInvoice.extended_media?._ === 'messageExtendedMedia' :
          paymentForm._ === 'payments.paymentReceipt'
      );
    const isTest = mediaInvoice ? mediaInvoice.pFlags.test : paymentForm.invoice.pFlags.test;
    const isStars = paymentForm._ === 'payments.paymentFormStars';

    const photo = mediaInvoice ? mediaInvoice.photo : (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).photo;
    const title = mediaInvoice ? mediaInvoice.title : paymentForm.title;
    const description = mediaInvoice ? mediaInvoice.description : paymentForm.description;

    setTitleKey(isReceipt ? 'PaymentReceipt' : 'PaymentCheckout');
    if(isTest) {
      setTitleSuffix(' (Test)');
    }

    setItem({photo, title, description, botPeerId: paymentForm.bot_id.toPeerId()});

    let savedInfo = (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).saved_info || (paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).info;
    const savedCredentials = (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).saved_credentials?.[0];
    // Validating the saved information is what hands it over to the bot: for a flexible invoice the
    // server turns the call into a shipping query carrying the name and the whole postal address. So
    // the checkout never validates while it is being built — only once the user has pressed Pay.
    let lastRequestedInfo: PaymentsValidatedRequestedInfo | undefined;
    // Bumped by every popup the user opens from a row. A press that is waiting for the server comes
    // back to a checkout they have moved on from, so the count is what tells it so.
    let interactions = 0;
    let [
      passwordState,
      providerPeerTitle
    ] = await Promise.all([
      savedCredentials && rootScope.managers.passwordManager.getState(),
      wrapPeerTitle({peerId: isStars ? NULL_PEER_ID : (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).provider_id.toPeerId()})
    ]);

    const wrapAmount = (amount: string | number) => {
      return paymentsWrapCurrencyAmount(amount, currency, false, USE_NATIVE_SYMBOL);
    };

    const {invoice} = paymentForm;
    const currency = invoice.currency;

    const isRecurring = invoice.pFlags.recurring && !isReceipt;
    const hasTerms = !!invoice.terms_url;

    const peerTitle2 = isRecurring || hasTerms ? await wrapPeerTitle({peerId: paymentForm.bot_id.toPeerId()}) : undefined;
    setLoading(false);

    const totalAmount = accumulate(invoice.prices.map(({amount}) => +amount), 0);
    const canTip = (invoice.max_tip_amount !== undefined && !isReceipt) ||
      !!(paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).tip_amount;

    const [shippingPrices, setShippingPrices] = createSignal<LabeledPrice[]>([]);
    const [tipAmount, setTipAmount] = createSignal(0);

    const getShippingAmount = () => accumulate(shippingPrices().map(({amount}) => +amount), 0);
    const getTipsAmount = () => canTip ? tipAmount() : 0;
    const getTotalTotal = () => totalAmount + getTipsAmount() + getShippingAmount();

    // The tip is typed into a plain input that keeps the caret pinned to the end, so the input owns
    // the text and the signal mirrors it — every write goes through here.
    const inputRightNumber = canTip ? new InputRightNumber({fontWeight: +FontWeightBold}) : undefined;
    const setTip = (amount: number) => {
      if(!inputRightNumber) return;
      if(invoice.max_tip_amount !== undefined) {
        amount = Math.min(+amount, +invoice.max_tip_amount);
      }
      // * always with its hundredths, which the input reads back as such: a round amount in rials shows none otherwise
      inputRightNumber.value = paymentsWrapCurrencyAmount(amount, currency, true, USE_NATIVE_SYMBOL, true, getCurrencyData(currency).exp);
      setTipAmount(amount);
    };

    if(inputRightNumber) {
      inputRightNumber.input.classList.add('input-clear', `${className}-tips-input`);
      inputRightNumber.input.setAttribute('aria-label', i18n(isReceipt ? 'PaymentTip' : 'PaymentTipOptional').textContent || '');
      inputRightNumber.input.readOnly = isReceipt;
      inputRightNumber.input.addEventListener('input', () => {
        setTip(+inputRightNumber.value.replace(/\D/g, ''));
      });

      setTip(isReceipt ? +((paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).tip_amount || 0) : 0);
    }

    const currencyData = getCurrencyData(currency);
    const symbolParts = [
      USE_NATIVE_SYMBOL ? currencyData.native || currencyData.symbol : currencyData.symbol,
      currencyData.space_between ? ' ' : ''
    ];
    if(!currencyData.symbol_left) symbolParts.reverse();
    const currencySymbol = symbolParts.join('');

    // * a standalone amount keeps its own order (`30,00 €` would read `€ 30,00` in a right-to-left
    // * line); the bot's label is of unknown direction
    const PriceLine = (props: {label: JSX.Element, amount: JSX.Element, class?: string}) => (
      <div class={classNames(`${className}-prices-price`, props.class)}>
        <span dir="auto">{props.label}</span>
        <span dir="auto">{props.amount}</span>
      </div>
    );

    setPrices(() => () => (
      <div class={`${className}-prices`}>
        <For each={[...invoice.prices, ...shippingPrices()]}>
          {(price) => <PriceLine label={wrapEmojiText(price.label)} amount={wrapAmount(price.amount)} />}
        </For>
        <Show when={inputRightNumber}>
          {(tipInput) => (
            <>
              <div
                class={classNames(`${className}-prices-price`, isReceipt && 'disable-hover')}
                style={isReceipt ? undefined : {cursor: 'text'}}
                onMouseDown={(e) => {
                  if(!findUpAsChild(e.target as HTMLElement, tipInput().input)) {
                    placeCaretAtEnd(tipInput().input);
                  }
                }}
              >
                <span>{i18n(isReceipt ? 'PaymentTip' : 'PaymentTipOptional')}</span>
                <span dir="ltr">
                  {currencyData.symbol_left && currencySymbol}
                  {tipInput().input}
                  {!currencyData.symbol_left && currencySymbol}
                </span>
              </div>
              <Show when={!isReceipt}>
                <div class={`${className}-tips`}>
                  <For each={invoice.suggested_tip_amounts}>
                    {(suggested) => (
                      <button
                        class={`${className}-tips-tip`}
                        dir="auto"
                        classList={{active: tipAmount() === +suggested}}
                        aria-pressed={tipAmount() === +suggested}
                        onClick={() => setTip(tipAmount() === +suggested ? 0 : +suggested)}
                      >{wrapAmount(suggested)}</button>
                    )}
                  </For>
                </div>
              </Show>
            </>
          )}
        </Show>
        <PriceLine
          class="is-total"
          label={i18n('PaymentTransactionTotal')}
          amount={wrapAmount(getTotalTotal())}
        />
      </div>
    ));

    const setRowIcon = async(row: PaymentRowState, icon?: string) => {
      const path = getPaymentBrandIconPath(icon);
      if(!path) {
        row.media[1](undefined);
        return;
      }

      const img = new Image();
      img.classList.add('media-photo');
      await renderImageFromUrlPromise(img, path);
      row.media[1](img);
    };

    const setRowTitle = (row: PaymentRowState, title: JSX.Element) => {
      row.title[1](title || '');
      row.subtitleVisible[1](!!title);
    };

    const setCardSubtitle = (card: PaymentCardDetailsResult) => {
      const {brand, str, icon} = getCardDetailsInfo(card);

      setRowIcon(methodRow, icon || brand.toLowerCase());
      setRowTitle(methodRow, str);
    };

    const onMethodClick = async() => {
      ++interactions;
      const user = useUser(rootScope.myId) as User.user;
      assumeType<PaymentsPaymentForm.paymentsPaymentForm>(paymentForm);

      const onFinish = ({token, card, fromPage}: {token: PaymentsCredentialsToken, card: PaymentCardDetailsResult, fromPage?: boolean}) => {
        previousToken = token, previousCardDetails = card;

        setCardSubtitle(card);
        // * the provider's page uncovers Pay when it likes: right under a press it asked the user for
        if(fromPage) payHold.start();
      };

      if(paymentForm.additional_methods) {
        showPaymentMethodsPopup({
          paymentForm,
          user,
          savedCard: previousCardDetails as PaymentCardDetails,
          onFinish
        });
      } else {
        showPaymentCardPopup({
          paymentForm,
          user,
          savedCard: previousCardDetails as PaymentCardDetails,
          onFinish
        });
      }
    };

    let previousCardDetails: PaymentCardDetailsResult | undefined, previousToken: PaymentsCredentialsToken | undefined;
    const methodRow = createPaymentRowState();

    const payHold = createPressHold();
    middlewareHelper.onDestroy(payHold.dispose);

    if(savedCredentials) {
      setCardSubtitle(savedCredentials);
    } else if((paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).credentials_title) {
      setCardSubtitle({title: (paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).credentials_title});
    }

    const providerRow = createPaymentRowState({title: providerPeerTitle});

    const providerAvatar = avatarNew({
      middleware: middleware,
      size: 32,
      peerId: isStars ? NULL_PEER_ID : (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).provider_id.toPeerId()
    });
    providerRow.media[1](providerAvatar.node);

    let shippingAddressRow: PaymentRowState, shippingNameRow: PaymentRowState, shippingEmailRow: PaymentRowState, shippingPhoneRow: PaymentRowState, shippingMethodRow: PaymentRowState;
    let lastShippingOption: ShippingOption | undefined, onShippingAddressClick: (focus?: Parameters<typeof showPaymentShippingPopup>[0]['focus']) => void, onShippingMethodClick: () => void;
    let setShippingOption: (shippingOption?: ShippingOption) => void;
    const setShippingTitle = invoice.pFlags.shipping_address_requested ? (info: PaymentShippingAddress) => {
      const postAddress = info.shipping_address;
      setRowTitle(shippingAddressRow, postAddress && [
        postAddress.city,
        postAddress.street_line1,
        postAddress.street_line2
      ].filter(Boolean).join(', '));

      shippingMethodRow.hidden[1](!lastRequestedInfo?.shipping_options && !isReceipt);
    } : undefined;

    const setShippingInfo = (info: PaymentRequestedInfo) => {
      setShippingTitle?.(info);
      shippingNameRow && setRowTitle(shippingNameRow, info.name);
      shippingEmailRow && setRowTitle(shippingEmailRow, info.email);
      shippingPhoneRow && setRowTitle(shippingPhoneRow, info.phone && ('+' + formatPhoneNumber(info.phone).formatted));
    };

    // A shipping option belongs to the address validation sent with payment. Resolve its id against the latest validation to get the current price.
    const chooseShippingOption = (id: ShippingOption['id']) => {
      setShippingOption(lastRequestedInfo?.shipping_options?.find((option) => option.id === id));
    };

    const setRequestedInfo = (requestedInfo: PaymentsValidatedRequestedInfo) => {
      lastRequestedInfo = requestedInfo;
      if(lastShippingOption) {
        chooseShippingOption(lastShippingOption.id);
      }
    };

    if(!isReceipt) {
      onShippingAddressClick = (focus) => {
        ++interactions;
        if(!inputInvoice) return;
        showPaymentShippingPopup({
          paymentForm: paymentForm as PaymentsPaymentForm.paymentsPaymentForm,
          inputInvoice,
          focus,
          onFinish: ({shippingAddress, requestedInfo}) => {
            setRequestedInfo(requestedInfo);
            savedInfo = (paymentForm as PaymentsPaymentForm.paymentsPaymentForm).saved_info = shippingAddress;
            setShippingInfo(shippingAddress);
          }
        });
      };
    }

    if(invoice.pFlags.shipping_address_requested) {
      setShippingOption = (shippingOption) => {
        const scrollable = scrollableRef();
        const scrollSaver = scrollable && new ScrollSaver(scrollable, '', true);
        scrollSaver?.save();

        lastShippingOption = shippingOption;
        setRowTitle(shippingMethodRow, shippingOption?.title);
        setShippingPrices(shippingOption ? shippingOption.prices : []);

        scrollSaver?.restore();
        scrollable?.onSizeChange();
      };

      shippingAddressRow = createPaymentRowState();

      shippingMethodRow = createPaymentRowState({hidden: true});
      onShippingMethodClick = () => {
        ++interactions;
        if(!lastRequestedInfo) return;
        showPaymentShippingMethodsPopup({
          paymentForm: paymentForm as PaymentsPaymentForm,
          requestedInfo: lastRequestedInfo,
          shippingOption: lastShippingOption,
          onFinish: (shippingOption) => chooseShippingOption(shippingOption.id)
        });
      };

      const shippingOption = (paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceipt).shipping;
      if(shippingOption) {
        setShippingOption(shippingOption);
      }
    }

    if(invoice.pFlags.name_requested) {
      shippingNameRow = createPaymentRowState();
    }

    if(invoice.pFlags.email_requested) {
      shippingEmailRow = createPaymentRowState();
    }

    if(invoice.pFlags.phone_requested) {
      shippingPhoneRow = createPaymentRowState();
    }

    if(savedInfo) {
      setShippingInfo(savedInfo);
    }

    const acceptTermsSignal = createSignal(!(!isReceipt && (isRecurring || hasTerms)));

    setRows(() => () => (
      <div>
          <PaymentRow
            state={methodRow}
            label="PaymentCheckoutMethod"
            icon="card_filled"
            class={`${className}-method-row`}
            mediaClass="media-container-cover"
            clickable={isReceipt ? undefined : onMethodClick}
          />
          <PaymentRow state={providerRow} label="PaymentCheckoutProvider" />
          <Show when={shippingAddressRow}>
            <PaymentRow
              state={shippingAddressRow}
              label="PaymentShippingAddress"
              icon="location_filled"
              clickable={isReceipt ? undefined : onShippingAddressClick.bind(null, undefined)}
            />
          </Show>
          <Show when={shippingMethodRow}>
            <PaymentRow
              state={shippingMethodRow}
              label="PaymentCheckoutShippingMethod"
              icon="shipping"
              clickable={isReceipt ? undefined : onShippingMethodClick}
            />
          </Show>
          <Show when={shippingNameRow}>
            <PaymentRow
              state={shippingNameRow}
              label="PaymentCheckoutName"
              icon="newprivate_filled"
              clickable={isReceipt ? undefined : onShippingAddressClick.bind(null, 'name')}
            />
          </Show>
          <Show when={shippingEmailRow}>
            <PaymentRow
              state={shippingEmailRow}
              label="PaymentShippingEmailPlaceholder"
              icon="mention_filled"
              clickable={isReceipt ? undefined : onShippingAddressClick.bind(null, 'email')}
            />
          </Show>
          <Show when={shippingPhoneRow}>
            <PaymentRow
              state={shippingPhoneRow}
              label="PaymentCheckoutPhoneNumber"
              icon="phone_filled"
              clickable={isReceipt ? undefined : onShippingAddressClick.bind(null, 'phone')}
            />
          </Show>
          <Show when={!isReceipt && (isRecurring || hasTerms)}>
            <hr />
            <Row class={`${className}-row`}>
              <Row.CheckboxField>
                <CheckboxFieldTsx signal={acceptTermsSignal} />
              </Row.CheckboxField>
              <Row.Title>{i18n(
                isRecurring ? 'Payments.Recurrent.Accept' : 'Payments.Terms.Accept',
                [wrapRichText(invoice.terms_url || ''), peerTitle2 ?? '']
              )}</Row.Title>
            </Row>
        </Show>
      </div>
    ));

    let hideVerification: (() => void) | undefined, lastTmpPasword: AccountTmpPassword | undefined;
    const validateSavedInfo = async(): Promise<void | false> => {
      const info = savedInfo;
      if(!info || !inputInvoice) {
        return false;
      }
      const since = interactions;
      let requestedInfo: PaymentsValidatedRequestedInfo | undefined;
      try {
        // * what the press agrees to hand over is what the checkout shows: the fields the invoice asks for,
        // * not all that was saved for other orders (Android's checkout sends them the same way)
        const {pFlags} = invoice;
        requestedInfo = await rootScope.managers.appPaymentsManager.validateRequestedInfo(inputInvoice, {
          _: 'paymentRequestedInfo',
          name: pFlags.name_requested ? info.name : undefined,
          phone: pFlags.phone_requested ? info.phone : undefined,
          email: pFlags.email_requested ? info.email : undefined,
          shipping_address: pFlags.shipping_address_requested ? info.shipping_address : undefined
        });
      } catch(err) {
        // not the information itself: a name, an address and a phone have no business in the logs
        console.error('validateRequestedInfo', err);
      }

      // The whole checkout stays live while the request is in flight: it can be closed, a row can
      // be opened and edited (`savedInfo` is only replaced when that editor is done, so the count
      // is what catches an edit still being made), the terms can be unticked. Anything of that and
      // the press this answers is spent: it must neither pay, nor open anything over what the user
      // is doing, nor replace information that carries a validation of its own.
      if(closed || interactions !== since || savedInfo !== info || payDisabled()) {
        return false;
      }

      if(!requestedInfo) {
        onShippingAddressClick();
        return false;
      }

      setRequestedInfo(requestedInfo);
      setShippingInfo(info);
      return onClick();
    };

    const onClick = (): MaybePromise<void | false> => {
      if(!inputInvoice) return false;
      const managers = bindManagersToSession(rootScope.managers);
      const missingInfo = invoice.pFlags.name_requested && !savedInfo?.name ? 'name' : (invoice.pFlags.email_requested && !savedInfo?.email ? 'email' : (invoice.pFlags.phone_requested && !savedInfo?.phone ? 'phone' : undefined));
      const requestsInfo = invoice.pFlags.shipping_address_requested || invoice.pFlags.name_requested ||
        invoice.pFlags.email_requested || invoice.pFlags.phone_requested;
      const savedInfoComplete = !!savedInfo && !missingInfo &&
        (!invoice.pFlags.shipping_address_requested || !!savedInfo.shipping_address);

      if(requestsInfo && savedInfoComplete && !lastRequestedInfo) {
        return validateSavedInfo();
      }

      if(invoice.pFlags.shipping_address_requested) {
        if(!lastRequestedInfo) {
          onShippingAddressClick();
          return false;
        } else if(!lastShippingOption && lastRequestedInfo.shipping_options) {
          onShippingMethodClick();
          return false;
        }
      } else if(missingInfo) {
        onShippingAddressClick(missingInfo);
        return false;
      }

      const since = interactions;
      const askPassword = async(card: PaymentSavedCredentials) => {
        const _passwordState = passwordState ?? await managers.passwordManager.getState();
        // * the checkout stays live meanwhile, as in `validateSavedInfo`: another card can be chosen
        if(closed || interactions !== since || payDisabled()) return;

        showPaymentCardConfirmationPopup({
          card: card.title,
          passwordState: _passwordState,
          onFinish: (tmpPassword) => {
            passwordState = undefined;
            lastTmpPasword = tmpPassword;
            simulateEvent(payButtonElement, 'click');

            const diff = tmpPassword.valid_until - getServerTime() - 5;
            const timeout = setTimeout(() => {
              if(lastTmpPasword === tmpPassword) {
                lastTmpPasword = undefined;
              }
            }, diff * 1000);
            middleware.onClean(() => {
              clearTimeout(timeout);
              lastTmpPasword = undefined;
            });
          }
        });
      };

      if(!previousCardDetails && !lastTmpPasword) {
        if(!savedCredentials) {
          onMethodClick();
          return false;
        }

        askPassword(savedCredentials);
        return false;
      }

      return Promise.resolve().then(async() => {
        const credentials = getPaymentCredentials({
          card: previousCardDetails,
          token: previousToken,
          savedCredentials,
          tmpPassword: lastTmpPasword
        });

        try {
          result = 'pending';
          const paymentResult = await managers.appPaymentsManager.sendPaymentForm(
            inputInvoice,
            (paymentForm as PaymentsPaymentForm).form_id,
            lastRequestedInfo?.id,
            lastShippingOption?.id,
            credentials,
            getTipsAmount()
          );

          if(paymentResult._ === 'payments.paymentResult') {
            onConfirmed();
          } else {
            await new Promise<void>((resolve, reject) => {
              hideVerification = showPaymentVerificationPopup({
                url: paymentResult.url,
                openPathAfter: !mediaInvoice?.extended_media,
                onFinish: () => {
                  hideVerification = undefined;
                  onConfirmed();
                },
                onClose: () => {
                  hideVerification = undefined;
                  if(confirmed) {
                    resolve();
                  } else {
                    const err = makeError(undefined, 'payment not finished');
                    (err as ApiError).handled = true;
                    reject(err);
                    result = 'failed';
                  }
                }
              }).hide;
            });
          }
        } catch(err) {
          result = 'failed';
          const type = (err as ApiError).type;
          if(type === 'TMP_PASSWORD_INVALID') {
            passwordState = lastTmpPasword = undefined;
            (err as ApiError).handled = true;
            // * not a press on Pay: it is disabled until this one ends
            if(savedCredentials) await askPassword(savedCredentials);
          } else if(!(err as ApiError).handled) {
            toastError(err as ApiError, 'payment error', managers, type === 'BOT_PRECHECKOUT_TIMEOUT' ? 'PaymentPrecheckoutTimeoutCard' : paymentErrorLangKey(type));
            (err as ApiError).handled = true;
          }

          throw err;
        }
      });
    };

    const onChange = () => {
      setPayDisabled(!acceptTermsSignal[0]());
    };

    if(isReceipt) {
      setPayButton({callback: () => {}, label: () => i18n('Done')});
    } else {
      setPayButton({
        callback: () => {
          if(!payHold.take()) {
            return false;
          }

          const result = onClick();
          return result instanceof Promise ? result : false;
        },
        label: () => i18n('PaymentCheckoutPay', [wrapAmount(getTotalTotal())])
      });
    }

    onChange();
    if(!isReceipt && (isRecurring || hasTerms)) {
      createRoot((dispose) => {
        middlewareHelper.onDestroy(dispose);
        createEffect(onChange);
      });
    }

    scrollableRef()?.onSizeChange();
  }

  build().catch((err) => {
    console.error('payment popup error', err);
    if(drawn) {
      setShow(false);
    } else {
      emitFinish();
    }
  });

  return emitter;
}

export async function createPaymentPopup(options: PopupPaymentOptions): Promise<PopupPaymentHandle> {
  let promise: Promise<PaymentsPaymentForm | PaymentsPaymentReceipt | undefined>;
  if(!options.paymentForm && !options.transaction && !options.noPaymentForm) {
    if(options.isReceipt) {
      const message = options.message!;
      promise = rootScope.managers.appPaymentsManager.getPaymentReceipt(
        message.peerId!,
        (message.media as MessageMedia.messageMediaInvoice).receipt_msg_id || (options.inputInvoice as InputInvoice.inputInvoiceMessage).msg_id
      );
    } else {
      promise = rootScope.managers.appPaymentsManager.getPaymentForm(options.inputInvoice!);
    }
  } else {
    promise = Promise.resolve(options.paymentForm);
  }

  const paymentForm = await promise;
  if(options.isCancelled?.()) {
    const {handle} = createPaymentHandle(noop);
    handle.dispatchEvent('finish', 'cancelled');
    toastNew({langPackKey: 'PaymentCancelled'});
    return handle;
  }

  const isStars = options.noPaymentForm ||
    options.transaction ||
    options.giftAction ||
    paymentForm?._ === 'payments.paymentFormStars' ||
    paymentForm?._ === 'payments.paymentReceiptStars' ||
    paymentForm?._ === 'payments.paymentFormStarGift';

  if(isStars) {
    return showStarsPayPopup({...options, paymentForm}) as PopupPaymentHandle;
  }

  return showPaymentPopup({...options, paymentForm});
}

export function getCardDetailsInfo(card: PaymentCardDetailsResult) {
  let brand: string;
  let str: string;
  let icon: string | undefined;
  if('title' in card) {
    brand = card.title.split(' ')[0];
    str = card.title;
    icon = card.icon;
  } else {
    brand = detectUnifiedCardBrand(card.cardNumber);
    str = brand + ' *' + card.cardNumber.split(' ').pop();
  }

  return {brand, str, icon};
}
