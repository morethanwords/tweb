import {createMemo, createSignal, Index, JSX, Match, onMount, Show, Switch, untrack, useContext} from 'solid-js';
import PopupElement, {createPopup, PopupContext} from './indexTsx';
import {Peer, PaymentsUniqueStarGiftValueInfo, StarGift, StarGiftAttribute, StarGiftAttributeRarity} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {StarsStar} from '@components/stars/starsAmount';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import Button from '@components/buttonTsx';
import {formatDate, formatFullSentTime} from '@helpers/date';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {MyStarGift} from '@appManagers/appGiftsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import showSendGiftPopup from '@components/popups/sendGift';
import Table, {TableButton, TablePeer, TableRow} from '@components/table';
import {NULL_PEER_ID, STARS_CURRENCY} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import {toastNew} from '@components/toast';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {StarGiftBackdrop} from '@components/stargifts/stargiftBackdrop';
import MediaHeader from '@components/mediaHeader';
import {ButtonMenuToggleTsx} from '@components/buttonMenuToggleTsx';
import {copyTextToClipboard} from '@helpers/clipboard';
import {showPickUser2Popup, showSharingPicker2Popup} from '@components/popups/pickUser';
import {I18nTsx} from '@helpers/solid/i18n';
import {useAppState} from '@stores/appState';
import transferStarGift from '@components/popups/transferStarGift';
import paymentsWrapCurrencyAmount, {paymentsWrapExactPrice} from '@helpers/paymentsWrapCurrencyAmount';
import showBuyResaleGiftPopup, {getStarGiftResaleQuote} from '@components/popups/buyResaleGift';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import showSellStarGiftPopup from '@components/popups/sellStarGift';
import toastGiftCooldown, {toastGiftRefusal} from '@components/popups/toastGiftCooldown';
import {getSavedStarGiftInput, inputStarGiftEquals} from '@appManagers/utils/gifts/inputStarGiftEquals';
import confirmationPopup from '@components/confirmationPopup';
import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import {updateStarGift} from '@appManagers/utils/gifts/updateStarGift';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import showStarGiftValuePopup from '@components/popups/starGiftValue';
import Icon from '@components/icon';
import {animateSingle, cancelAnimationByKey} from '@helpers/animation';
import {openStarGiftWear} from '@components/popups/starGiftWear';
import {setQuizHint} from '@components/quizHint';
import createStarGiftUpgradePopup from '@components/popups/starGiftUpgrade';
import classNames from '@helpers/string/classNames';
import {createPaymentPopup} from '@components/popups/payment';
import {StarGiftUpgradePreview} from '@appManagers/appGiftsManager';
import {rgbIntToHex} from '@helpers/color';
import wrapSticker from '@components/wrappers/sticker';
import createMiddleware from '@helpers/solid/createMiddleware';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import {SimpleAnimation} from '@helpers/solid/animations';
import BezierEasing from '@vendor/bezierEasing';
import {AnimatedSuper} from '@components/animatedSuper';
import {ConfettiContainer, ConfettiRef} from '@components/confetti';
import {PreloaderTsx} from '@components/putPreloader';
import {showCreateStarGiftOfferPopup} from '@components/popups/createStarGiftOffer';
import {getCanManagePeerGifts} from '@components/stargifts/canManageGifts';
import {giftPinMenuButtons} from '@components/stargifts/giftPinMenuButtons';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {GiftAttributeValue} from '@components/stargifts/giftAttributeValue';
import toastError from '@components/toastError';
import {getServerTime} from '@stores/serverTime';

const attributeValueKeyFrames = (element: Element, removed: boolean) => [
  {opacity: 0, transform: `translateY(${removed ? '-14px' : '14px'}) scaleY(0.5)`},
  {opacity: 1, transform: 'translateY(0)'}
]

const attributeIntervalEasing = BezierEasing(0.5, 0, 1, 1);

function calculateEasedIntervals(count: number, duration: number): number[] {
  const intervals: number[] = [];
  for(let i = 0; i < count; i++) {
    const t0 = i / count;
    const t1 = (i + 1) / count;
    const interval = (attributeIntervalEasing(t1) - attributeIntervalEasing(t0)) * duration;
    intervals.push(interval);
  }
  return intervals;
}

type AnimatedAttributeValueItem = {name: string, rarity: StarGiftAttributeRarity};
function AnimatedAttributeValue(props: {
  items: AnimatedAttributeValueItem[],
  actual: AnimatedAttributeValueItem,
  duration: number,
  count: number,
  onComplete?: () => void,
  onClick?: () => void
  started: boolean
}) {
  const [position, setPosition] = createSignal(0);

  const items: AnimatedAttributeValueItem[] = [];
  while(items.length < props.count - 1) {
    const left = props.count - 1 - items.length;
    items.push(...props.items.slice(0, left));
  }
  items.push(props.actual);

  const intervals = calculateEasedIntervals(items.length, props.duration);

  onMount(() => {
    function scheduleNext(index: number) {
      setTimeout(() => {
        const nextIndex = index + 1;
        setPosition(nextIndex);
        if(nextIndex < items.length - 1) {
          scheduleNext(nextIndex);
        } else {
          props.onComplete?.();
        }
      }, intervals[index]);
    }

    function scheduleRandom() {
      let randomIndex = Math.floor(Math.random() * items.length);
      if(position() === randomIndex) {
        randomIndex = (randomIndex + 1) % items.length;
      }
      setPosition(randomIndex);

      setTimeout(() => {
        if(props.started) {
          scheduleNext(0);
        } else {
          scheduleRandom();
        }
      }, 150);
    }

    if(props.started) {
      scheduleNext(0);
    } else {
      scheduleRandom();
    }
  });

  return (
    <SimpleAnimation
      keyframes={attributeValueKeyFrames}
      mode="replacement"
      appear={true}
    >
      <Switch>
        <Index each={items}>
          {(item, index) => (
            <Match when={index === position()}>
              <GiftAttributeValue
                name={item().name}
                rarity={item().rarity}
                onClick={props.onClick}
              />
            </Match>
          )}
        </Index>
      </Switch>
    </SimpleAnimation>
  )
}

function UpgradeAnimation(props: {
  preview: StarGiftUpgradePreview,
  actualModel: StarGiftAttribute.starGiftAttributeModel,
  actualBackdrop: StarGiftAttribute.starGiftAttributeBackdrop,
  confetti: ConfettiRef,
  onReady: () => void,
  onComplete: () => void
}) {
  const MODELS_COUNT = 20;
  const BACKDROPS_COUNT = 5;
  const MODEL_WIDTH = 120;
  const MODEL_GAP = 100;
  const MODELS_DURATION = 2000;
  const BACKDROPS_DURATION = 700;

  const models: StarGiftAttribute.starGiftAttributeModel[] = [];
  while(models.length < MODELS_COUNT - 1) {
    const left = MODELS_COUNT - 1 - models.length;
    models.push(...props.preview.models.slice(0, left));
  }
  models.push(props.actualModel);

  const backdrops: StarGiftAttribute.starGiftAttributeBackdrop[] = [];
  while(backdrops.length < BACKDROPS_COUNT - 1) {
    const left = BACKDROPS_COUNT - 1 - backdrops.length;
    backdrops.push(...props.preview.backdrops.slice(0, left));
  }
  backdrops.push(props.actualBackdrop);

  const totalSections = backdrops.length + 2;
  const sectionSize = 100 / totalSections;
  const colors = backdrops.map((b) => rgbIntToHex(b.edge_color));
  const lastColor = colors[colors.length - 1];
  const gradientStopsStr = [
    `${colors[0]} 0%`, `${colors[0]} ${sectionSize}%`,
    ...colors.flatMap((color, i) => {
      const base = (i + 1) * sectionSize;
      return [`${color} ${base + sectionSize * 0.33}%`, `${color} ${base + sectionSize * 0.67}%`];
    }),
    `${lastColor} ${(totalSections - 1) * sectionSize}%`, `${lastColor} 100%`
  ].join(', ');

  let modelsContainer!: HTMLDivElement;
  let backdropEl!: HTMLDivElement;
  const [loading, setLoading] = createSignal(true);

  onMount(async() => {
    const middleware = createMiddleware();

    let lastPlayer: LottiePlayer;
    await Promise.all(models.map(async(model, idx) => {
      const div = document.createElement('div');
      const isLast = idx === models.length - 1;
      div.classList.add('popup-star-gift-info-upgrade-model');
      if(isLast) {
        div.classList.add('last');
      }
      modelsContainer.appendChild(div);

      return wrapSticker({
        doc: model.document as MyDocument,
        div,
        width: MODEL_WIDTH,
        height: MODEL_WIDTH,
        play: false,
        needFadeIn: false,
        middleware: middleware.get()
      }).then(({render}) => render).then((player) => {
        if(isLast) {
          lastPlayer = player as LottiePlayer;
        }
      });
    }));

    props.onReady();
    setLoading(false);

    const containerWidth = modelsContainer.parentElement!.offsetWidth;
    const totalModelsWidth = MODELS_COUNT * MODEL_WIDTH + (MODELS_COUNT - 1) * MODEL_GAP;
    const reflect = I18n.getIsRTL() ? -1 : 1;
    const startGap = (containerWidth - MODEL_WIDTH) / 2;
    const startOffset = startGap * reflect;
    const endOffset = -(totalModelsWidth - containerWidth + startGap) * reflect;
    const containerCenter = containerWidth / 2;
    const modelDivs = Array.from(modelsContainer.children) as HTMLDivElement[];

    const animation = modelsContainer.animate([
      {transform: `translateX(${startOffset}px)`},
      {transform: `translateX(${endOffset}px)`}
    ], {
      duration: MODELS_DURATION,
      easing: 'cubic-bezier(1.00,1.00,0.35,1.00)',
      fill: 'forwards'
    });

    let finishing = false;
    const updateModels = () => {
      const containerRect = modelsContainer.parentElement!.getBoundingClientRect();
      for(const div of modelDivs) {
        const rect = div.getBoundingClientRect();
        const modelCenter = rect.left + rect.width / 2 - containerRect.left;
        const distFromCenter = Math.abs(modelCenter - containerCenter);
        const t = Math.min(distFromCenter / containerCenter, 1);
        const scaleY = 1 - t * 0.2;
        const scaleX = 1 - t * 0.5;
        div.style.transform = `scale(${scaleX}, ${scaleY})`;
        if(!finishing) {
          const opacity = 1 - t * 0.5;
          div.style.opacity = `${opacity}`;
        }
      }
      return animation.playState === 'running';
    };
    animateSingle(updateModels, modelsContainer);
    animation.addEventListener('finish', () => cancelAnimationByKey(modelsContainer));

    setTimeout(() => {
      modelsContainer.classList.add('finishing');
      finishing = true
      lastPlayer.playOrRestart();
      lastPlayer.addEventListener('enterFrame', (frameNo) => {
        if(frameNo === lastPlayer.maxFrame) {
          lastPlayer.stop(false);
          middleware.destroy();
          props.onComplete();
        }
      });
    }, MODELS_DURATION - 500);
    setTimeout(() => {
      props.confetti.create({mode: 'poppers'});
    }, MODELS_DURATION - 750);

    setTimeout(() => backdropEl.animate([
      {backgroundPosition: `${reflect > 0 ? 0 : 100}% 0%`},
      {backgroundPosition: `${reflect > 0 ? 100 : 0}% 0%`}
    ], {
      duration: BACKDROPS_DURATION,
      easing: 'linear',
      fill: 'forwards'
    }), 50);

    setTimeout(() => {
      backdropEl.classList.add('finishing');
    }, BACKDROPS_DURATION - 200);
  });

  return (
    <>
      <div
        ref={backdropEl}
        class="popup-star-gift-info-upgrade-backdrops"
        style={{
          'background': `linear-gradient(to ${I18n.getIsRTL() ? 'left' : 'right'}, ${gradientStopsStr})`,
          'background-size': `${totalSections * 100}% 100%`
        }}
      />
      <div class="popup-star-gift-info-upgrade-models-container">
        <Show when={loading()}>
          <PreloaderTsx />
        </Show>
        <div ref={modelsContainer} class="popup-star-gift-info-upgrade-models" style={{display: loading() ? 'none' : undefined}} />
      </div>
    </>
  );
}

function AnimatedCollectibleNumber(props: {
  targetNumber: number,
  started: boolean
}) {
  let containerRef!: HTMLSpanElement;

  onMount(() => {
    const targetStr = String(props.targetNumber);
    const digitCount = targetStr.length;

    // ! cant use AnimatedCounter because of the comma separator
    const digitAnimators: {animator: AnimatedSuper, placeholder: HTMLElement}[] = [];
    for(let i = 0; i < digitCount; i++) {
      const posFromRight = digitCount - i;
      if(posFromRight < digitCount && posFromRight % 3 === 0) {
        const comma = document.createElement('div');
        comma.className = 'animated-counter-decimal';
        comma.textContent = ',';
        containerRef.appendChild(comma);
      }

      const item = document.createElement('div');
      item.className = 'animated-counter-decimal';

      const placeholder = document.createElement('div');
      placeholder.className = 'animated-counter-decimal-placeholder';

      const animator = new AnimatedSuper({duration: 100});
      animator.container.className = 'animated-counter-decimal-wrapper';

      item.append(placeholder, animator.container);
      containerRef.appendChild(item);
      digitAnimators.push({animator, placeholder});
    }

    const getRandomDigit = () => Math.floor(Math.random() * 10);

    const setDigits = (lockedFromLeft: number, animate: boolean) => {
      for(let i = 0; i < digitCount; i++) {
        const {animator, placeholder} = digitAnimators[i];
        let newDigit: number;
        if(i < lockedFromLeft) {
          newDigit = parseInt(targetStr[i]);
        } else {
          newDigit = getRandomDigit();
          if(i === 0 && newDigit === 0) newDigit = 1
        }

        const previousDigit = animator.rows[Object.keys(animator.rows)[0]] ?
          parseInt(Object.keys(animator.rows)[0]) : -1;

        const row = animator.getRow(newDigit, animate);
        row.textContent = placeholder.textContent = String(newDigit);

        if(animate && previousDigit !== newDigit) {
          animator.animate(newDigit, previousDigit, newDigit > previousDigit, true);
        } else if(!animate) {
          animator.setNewRow(newDigit);
        }
      }
    };

    setDigits(0, false);

    const totalUpdates = 10;
    const totalDuration = 2000;
    const intervals = calculateEasedIntervals(totalUpdates, totalDuration);

    let updateCount = 0;

    function scheduleNext() {
      setTimeout(() => {
        updateCount++;

        const progress = updateCount / totalUpdates;
        const lockedDigits = Math.min(
          digitCount,
          Math.floor(progress * (digitCount + 1))
        );

        if(updateCount >= totalUpdates) {
          setDigits(digitCount, true);
        } else {
          setDigits(lockedDigits, true);
          scheduleNext();
        }
      }, intervals[updateCount]);
    }

    function scheduleRandom() {
      setTimeout(() => {
        setDigits(0, true)
        if(props.started) {
          scheduleNext();
        } else {
          scheduleRandom()
        }
      }, 150);
    }

    if(props.started) {
      scheduleNext();
    } else {
      scheduleRandom()
    }
  });

  return <span ref={containerRef} class="animated-counter" />;
}

export type StarGiftAttributeForClick = StarGiftAttribute.starGiftAttributeModel |
  StarGiftAttribute.starGiftAttributeBackdrop |
  StarGiftAttribute.starGiftAttributePattern;

export default function showStarGiftInfoPopup(options: {
  gift: MyStarGift,
  onClickAway?: () => void,
  resaleRecipient?: PeerId,
  onAttributeClick?: (attribute: StarGiftAttributeForClick) => void,
  upgradeAnimation?: StarGiftUpgradePreview
}) {
  const myGift = options.gift;
  const {onClickAway, resaleRecipient, onAttributeClick, upgradeAnimation} = options;

  const rawOwnerId = myGift.raw._ === 'starGiftUnique' ? myGift.raw.owner_id : undefined;
  const canUpgrade = myGift.raw._ === 'starGift' && myGift.saved?.pFlags.can_upgrade && (
    myGift.ownerId === rootScope.myId ||
    myGift.saved?.prepaid_upgrade_hash !== undefined
  );

  let cancelled = false;
  const [show, setShow] = createSignal(true);
  const handle = {
    hide: () => {
      cancelled = true;
      setShow(false);
    }
  };

  let containerEl!: HTMLDivElement;

  function Inner(props: {
    value: PaymentsUniqueStarGiftValueInfo | null,
    canManageGifts: boolean,
    listed: () => Pick<MyStarGift, 'saved' | 'input'> | null | undefined,
    listedPromise: Promise<Pick<MyStarGift, 'saved' | 'input'> | null>
  }) {
    const context = useContext(PopupContext);
    if(!context) {
      throw new Error('PopupContext is required');
    }
    const middleware = untrack(() => context.middlewareHelper).get();
    const {
      saved,
      raw: gift,
      ownerId,
      sticker,
      isIncoming,
      isConverted,
      collectibleAttributes
    } = myGift;

    const regularGift = gift._ === 'starGift' ? gift : undefined;
    const isUnavailable = !saved && regularGift?.availability_remains === 0;
    const fromId = saved?.from_id ? getPeerId(saved.from_id) : NULL_PEER_ID;
    const date = saved ? new Date(saved.date * 1000) : null;
    const firstSaleDate = regularGift?.first_sale_date ? new Date(regularGift.first_sale_date * 1000) : null;
    const lastSaleDate = regularGift?.last_sale_date ? new Date(regularGift.last_sale_date * 1000) : null;
    const starsValue = regularGift?.stars;

    const input = getSavedStarGiftInput(myGift);
    const ownerPeerId = myGift.ownerId;
    const isEditableUniqueGift = gift._ === 'starGiftUnique' && ownerPeerId !== undefined && props.canManageGifts;
    const canSave = saved && (gift._ === 'starGift' && isIncoming && !isConverted || isEditableUniqueGift)

    const [isListed, setIsListed] = createSignal((gift as StarGift.starGiftUnique).resell_amount !== undefined);
    const [resellOnlyTon, setResellOnlyTon] = createSignal(myGift.resellOnlyTon);
    const [resellPriceTon, setResellPriceTon] = createSignal(myGift.resellPriceTon);
    const [resellPriceStars, setResellPriceStars] = createSignal(myGift.resellPriceStars);
    const resalePrice = () => getStarGiftResaleQuote({
      resellOnlyTon: resellOnlyTon(),
      resellPriceStars: resellPriceStars(),
      resellPriceTon: resellPriceTon()
    });
    const isResale = () => (
      gift._ === 'starGiftUnique' &&
      !isEditableUniqueGift &&
      !gift.pFlags.onchain_sale &&
      !gift.pFlags.fixed_sale &&
      !gift.pFlags.my_sale &&
      resalePrice() !== undefined &&
      (!rawOwnerId || getPeerId(rawOwnerId) !== rootScope.myId)
    );
    const hasResaleSubtitle = () => isResale() && Boolean(resellOnlyTon()) && resellPriceStars() !== undefined;
    const [isWearing, setIsWearing] = createSignal(myGift.isWearing);
    const [upgradeAnimationStarted, setUpgradeAnimationStarted] = createSignal(false);
    const [upgradeAnimationComplete, setUpgradeAnimationComplete] = createSignal(!upgradeAnimation);

    subscribeOn(rootScope)('star_gift_update', (event) => {
      if(inputStarGiftEquals(myGift, event.input)) {
        if(event.resalePrice) {
          setIsListed(event.resalePrice.length > 0);
          updateStarGift(myGift, event);
          setResellOnlyTon(myGift.resellOnlyTon);
          setResellPriceTon(myGift.resellPriceTon);
          setResellPriceStars(myGift.resellPriceStars);
        }
        if(event.wearing !== undefined) {
          setIsWearing(event.wearing);
          createSnackbar({
            icon: event.wearing ? 'crown_filled' : 'crownoff_filled',
            textElement: event.wearing ?
              i18n('SetAsEmojiStatusInfo') :
              i18n('StarGiftWearStopped', [getCollectibleName(gift as StarGift.starGiftUnique)])
          });
        }
      }
    })

    subscribeOn(rootScope)('emoji_status_change', async() => {
      const self = await rootScope.managers.appUsersManager.getSelf();
      const wearingGiftId = self?.emoji_status?._ === 'emojiStatusCollectible' ? self.emoji_status.collectible_id : null;
      setIsWearing(wearingGiftId === gift.id);
    })

    const openPeer = (peerId: PeerId) => {
      hotReloadGuard.appImManager.setInnerPeer({peerId})
      onClickAway?.()
      context.hide()
    }

    const handleAttributeClick = (attribute: StarGiftAttribute.starGiftAttributeModel | StarGiftAttribute.starGiftAttributeBackdrop | StarGiftAttribute.starGiftAttributePattern) => {
      if(onAttributeClick) {
        onAttributeClick(attribute);
        return
      }

      showSendGiftPopup({
        peerId: rootScope.myId,
        resaleParams: {
          giftId: (gift as StarGift.starGiftUnique).gift_id,
          filter: attribute
        }
      })
    }

    let loading = false;
    const toggleGiftHidden = () => {
      if(loading || !input || !saved) return;
      loading = true;
      context.managers.appGiftsManager.toggleGiftHidden(input, !saved.pFlags.unsaved).then(() => {
        context.hide();
      });
    }

    const handleConfirm = async(): Promise<boolean | void> => {
      if(canUpgrade) {
        await createStarGiftUpgradePopup({
          gift: myGift,
          descriptionForPeerId: myGift.ownerId === rootScope.myId ? undefined : myGift.ownerId
        });
        return;
      }

      if(!isResale()) {
        return;
      }

      const recipientId = resaleRecipient ?? rootScope.myId;
      const giftUnique = myGift.raw as StarGift.starGiftUnique;
      showBuyResaleGiftPopup({
        recipientId,
        gift: myGift,
        onFinish: async(bought) => {
          if(!bought) {
            return;
          }

          context.hide();

          const isSelf = recipientId === rootScope.myId;
          if(isSelf) {
            toastNew({
              langPackKey: 'StarGiftResaleBoughtSelf',
              langPackArguments: [`${giftUnique.title} #${numberThousandSplitter(giftUnique.num, ',')}`]
            })
          } else {
            toastNew({
              langPackKey: 'StarGiftResaleBoughtOther',
              langPackArguments: [await wrapPeerTitle({peerId: recipientId, onlyFirstName: true})]
            })
          }
        }
      })

      return false;
    };

    const confirmContent = () => {
      const price = resalePrice();
      if(isResale() && price) {
        const recipient = resaleRecipient ?? rootScope.myId;
        const nodes: JSX.Element[] = [
          i18n(recipient !== rootScope.myId ? 'StarGiftResaleSend' : 'StarGiftResaleBuy', [
            paymentsWrapExactPrice(price.amount, price.currency)
          ])
        ];

        const starsPrice = resellPriceStars();
        if(hasResaleSubtitle() && starsPrice !== undefined) {
          const span = i18n('StarGiftResaleStarsAmount', [
            paymentsWrapCurrencyAmount(starsPrice, STARS_CURRENCY)
          ]);
          span.classList.add('popup-star-gift-info-resale-stars-amount');
          nodes.push(span);
        }

        return nodes;
      }

      if(canUpgrade) {
        return [
          i18n(myGift.saved?.prepaid_upgrade_hash ? 'StarGiftGiftUpgrade' : 'StarGiftStatusUpgrade'),
          Icon('arrow_up_circle_filled')
        ];
      }

      return i18n('OK');
    };

    const tableContent = createMemo(() => {
      const rows: TableRow[] = [];

      if(gift._ === 'starGiftUnique') {
        if(gift.owner_id) {
          const giftOwnerPeerId = getPeerId(gift.owner_id);
          rows.push([
            'StarGiftOwner',
            <TablePeer
              peerId={giftOwnerPeerId}
              onClick={() => openPeer(giftOwnerPeerId)}
            />
          ]);
        } else if(gift.owner_name) {
          rows.push([
            'StarGiftOwner',
            gift.owner_name
          ]);
        }

        if(collectibleAttributes) {
          rows.push([
            'StarGiftModel',
            upgradeAnimation ? (
              <AnimatedAttributeValue
                items={upgradeAnimation.models}
                actual={collectibleAttributes.model}
                duration={2000}
                count={10}
                onClick={() => handleAttributeClick(collectibleAttributes.model)}
                started={upgradeAnimationStarted()}
              />
            ) : (
              <GiftAttributeValue
                name={collectibleAttributes.model.name}
                rarity={collectibleAttributes.model.rarity}
                onClick={() => handleAttributeClick(collectibleAttributes.model)}
              />
            )
          ]);

          rows.push([
            'StarGiftBackdrop',
            upgradeAnimation ? (
              <AnimatedAttributeValue
                items={upgradeAnimation.backdrops}
                actual={collectibleAttributes.backdrop}
                duration={800}
                count={4}
                onClick={() => handleAttributeClick(collectibleAttributes.backdrop)}
                started={upgradeAnimationStarted()}
              />
            ) : (
              <GiftAttributeValue
                name={collectibleAttributes.backdrop.name}
                rarity={collectibleAttributes.backdrop.rarity}
                onClick={() => handleAttributeClick(collectibleAttributes.backdrop)}
              />
            )
          ]);

          rows.push([
            'StarGiftPattern',
            upgradeAnimation ? (
              <AnimatedAttributeValue
                items={upgradeAnimation.patterns}
                actual={collectibleAttributes.pattern}
                duration={1000}
                count={5}
                onClick={() => handleAttributeClick(collectibleAttributes.pattern)}
                started={upgradeAnimationStarted()}
              />
            ) : (
              <GiftAttributeValue
                name={collectibleAttributes.pattern.name}
                rarity={collectibleAttributes.pattern.rarity}
                onClick={() => handleAttributeClick(collectibleAttributes.pattern)}
              />
            )
          ]);
        }

        rows.push([
          'StarGiftAvailability',
          i18n('StarGiftAvailabilityIssued', [
            numberThousandSplitter(gift.availability_issued),
            numberThousandSplitter(gift.availability_total)
          ])
        ]);

        const value = props.value;
        if(value) {
          rows.push([
            'StarGiftValue',
            <>
              <span dir="ltr">~{paymentsWrapCurrencyAmount(value.value, value.currency)}</span>
              <TableButton
                text="StarGiftValueLearnMore"
                onClick={() => {
                  showStarGiftValuePopup({gift: myGift, value});
                }}
              />
            </>
          ]);
        }

        return rows;
      }

      if(fromId !== NULL_PEER_ID) {
        rows.push([
          'StarGiftFromShort',
          <>
            <TablePeer
              peerId={fromId}
              onClick={() => openPeer(fromId)}
            />
            <TableButton
              text="StarGiftSendInline"
              onClick={() => {
                context.hide();
                showSendGiftPopup({peerId: fromId});
              }}
            />
          </>
        ]);
      }

      if(date) {
        rows.push([
          'StarGiftDate',
          <span>{formatFullSentTime(date.getTime() / 1000 | 0)}</span>
        ]);
      }

      if(isUnavailable) {
        if(firstSaleDate) {
          rows.push([
            'StarGiftUnavailableFirstSale',
            <span>{formatFullSentTime(firstSaleDate.getTime() / 1000 | 0)}</span>
          ]);
        }

        if(lastSaleDate) {
          rows.push([
            'StarGiftUnavailableLastSale',
            <span>{formatFullSentTime(lastSaleDate.getTime() / 1000 | 0)}</span>
          ]);
        }
      }

      const convertStars = saved?.convert_stars;
      const convertPeriodMax = useAppState()[0].appConfig.stargifts_convert_period_max;
      const canConvert = Boolean(
        convertStars &&
        date &&
        isIncoming &&
        !isConverted &&
        convertPeriodMax !== undefined &&
        (getServerTime() - (date.getTime() / 1000 | 0)) < convertPeriodMax
      );
      rows.push([
        'StarGiftValue',
        <>
          <StarsStar />
          {starsValue}
          {canConvert && convertStars && (
            <TableButton
              text="StarGiftConvertButton"
              textArgs={[convertStars]}
              onClick={async() => {
                const managers = context.managers;
                try {
                  await confirmationPopup({
                    managers,
                    titleLangKey: 'StarGiftSellTitlePopup',
                    descriptionLangKey: 'StarGiftConvertText',
                    descriptionLangArgs: [convertStars],
                    button: {
                      langKey: 'StarGiftConvertButton',
                      langArgs: [convertStars]
                    }
                  });
                } catch(err) {
                  return;
                }

                try {
                  if(!input) throw new Error('Missing gift input');
                  await managers.appGiftsManager.convertGift(input);
                  context.hide();
                  toastNew({langPackKey: 'StarGiftGotStars', langPackArguments: [+convertStars]});
                } catch(err) {
                  toastNew({langPackKey: 'Error.AnError'});
                }
              }}
            />
          )}
        </>
      ]);

      if(gift.availability_total && gift.availability_total > 0) {
        rows.push([
          'StarGiftAvailability',
          i18n('StarGiftAvailabilityValue2', [
            numberThousandSplitter(gift.availability_remains ?? 0),
            numberThousandSplitter(gift.availability_total)
          ])
        ]);
      }

      if(gift._ === 'starGift' && saved?.pFlags.can_upgrade) {
        rows.push([
          'StarGiftStatus',
          i18n('StarGiftStatusNonUnique')
        ]);
      }

      return rows;
    })

    const [originalDetails, setOriginalDetails] = createSignal(collectibleAttributes?.original);

    const tableFooter = () => {
      const original = originalDetails();
      if(original) {
        const wrapPeer = (peer: Peer) => {
          const peerId = getPeerId(peer);
          return (
            <PeerTitleTsx
              peerId={peerId}
              onlyFirstName
              onClick={() => openPeer(peerId)}
            />
          );
        };

        let key: LangPackKey;
        const args: JSX.Element[] = [];

        if(original.sender_id) {
          key = original.message ? 'StarGiftOriginalDetailsSenderComment' : 'StarGiftOriginalDetailsSender';
          args.push(wrapPeer(original.sender_id));
        } else {
          key = original.message ? 'StarGiftOriginalDetailsComment' : 'StarGiftOriginalDetailsBasic';
        }

        args.push(wrapPeer(original.recipient_id));
        args.push(formatDate(new Date(original.date * 1000)));

        if(original.message) {
          const span = document.createElement('span');
          const wrapped = wrapMessageEntities(original.message.text, original.message.entities)
          span.append(wrapRichText(wrapped.message, {entities: wrapped.totalEntities}));
          args.push(span);
        }

        return (
          <div class={classNames('popup-star-gift-info-original', Boolean(saved?.drop_original_details_stars) && 'has-delete')}>
            <I18nTsx key={key} args={args} />
            {saved?.drop_original_details_stars && (
              <ButtonIconTsx
                icon="delete"
                aria-label={I18n.format('Delete', true)}
                onClick={async() => {
                  if(!input) return;
                  let popup: Awaited<ReturnType<typeof createPaymentPopup>>;
                  try {
                    popup = await createPaymentPopup({
                      inputInvoice: {
                        _: 'inputInvoiceStarGiftDropOriginalDetails',
                        stargift: input
                      }
                    });
                  } catch(err) {
                    toastError(err as ApiError, 'drop original details form error');
                    return;
                  }

                  popup.addEventListener('finish', (result) => {
                    if(result === 'paid') {
                      setOriginalDetails(undefined);
                      if(collectibleAttributes) delete collectibleAttributes.original;
                    }
                  });
                }}
              />
            )}
          </div>
        )
      }

      if(saved?.message) {
        return wrapRichText(saved.message.text, {entities: saved.message.entities});
      }
    }

    const handleShare = () => {
      const managers = bindManagersToSession(rootScope.managers);
      showSharingPicker2Popup().then(({peerId, threadId, monoforumThreadId}) => {
        managers.appMessagesManager.sendText({peerId, threadId, replyToMonoforumPeerId: monoforumThreadId, text: 'https://t.me/nft/' + (gift as StarGift.starGiftUnique).slug});
        hotReloadGuard.appImManager.setInnerPeer({peerId, threadId, monoforumThreadId});
        context.hide();
      });
    }

    const handleSetAsTheme = async() => {
      let peerId: PeerId;
      try {
        peerId = await showPickUser2Popup({
          peerType: ['dialogs', 'contacts'],
          filterPeerTypeBy: ['isRegularUser', 'isBot'],
          titleLangKey: 'SelectChat'
        });
      } catch(err) {
        return;
      }

      context.managers.appThemesManager.setChatTheme(peerId, {
        _: 'chatThemeUniqueGift',
        gift,
        theme_settings: []
      }).catch(() => {
        toastNew({langPackKey: 'Error.AnError'});
      });
      hotReloadGuard.appImManager.setInnerPeer({peerId});
      context.hide();
    };

    const handleSell = async(changePrice = false) => {
      if(!isEditableUniqueGift || !saved || !input) return;

      if(isListed() && !changePrice) {
        await confirmationPopup({
          titleLangKey: 'StarGiftUnlistTitle',
          titleLangArgs: [getCollectibleName(gift as StarGift.starGiftUnique)],
          descriptionLangKey: 'StarGiftUnlistText',
          button: {
            langKey: 'StarGiftUnlistConfirm'
          }
        });
        try {
          await context.managers.appGiftsManager.updateResalePrice(input, null);
        } catch(err) {
          toastGiftRefusal(err as ApiError, 'unlist gift error', context.managers);
          return;
        }

        createSnackbar({
          icon: 'tag_alt_crossed_filled',
          textElement: i18n('StarGiftResaleRemoved', [getCollectibleName(gift as StarGift.starGiftUnique)])
        })
        return
      }

      const now = getServerTime();
      if(saved.can_resell_at !== undefined && saved.can_resell_at > now) {
        toastGiftCooldown('StarGiftResaleCooldown', saved.can_resell_at - now);
        return
      }

      showSellStarGiftPopup({
        gift: myGift,
        allowUnlist: changePrice,
        onFinish: (result) => {
          if(result !== 'cancel') {
            createSnackbar({
              icon: result === 'list' ? 'tag_alt_filled' : 'tag_alt_crossed_filled',
              textElement: i18n(
                result === 'list' ? 'StarGiftResaleListed' : 'StarGiftResaleRemoved',
                [getCollectibleName(gift as StarGift.starGiftUnique)]
              )
            })
          }
        }
      })
    }

    let transferring = false;
    const handleTransfer = async() => {
      if(transferring) return;
      let giftToTransfer = myGift;
      if(!giftToTransfer.saved) {
        let resolved = props.listed();
        if(!resolved?.saved && gift._ === 'starGiftUnique' && ownerPeerId !== undefined && props.canManageGifts) {
          transferring = true;
          try {
            resolved = resolved === undefined ?
              await props.listedPromise :
              await context.managers.appGiftsManager.getSavedGiftBySlug(gift.slug, ownerPeerId).catch((): null => null);
          } finally {
            transferring = false;
          }
          if(context.destroyed || isSessionLeaving(getManagersSession(context.managers))) return;
        }
        if(resolved?.saved) {
          giftToTransfer = {...myGift, saved: resolved.saved, input: resolved.input ?? myGift.input};
        }
      }

      if(await transferStarGift(giftToTransfer, undefined, context.managers)) {
        context.hide();
      }
    };

    const createSnackbar = (params: Omit<Parameters<typeof setQuizHint>[0], 'appendTo' | 'from'>) => {
      return setQuizHint({
        class: 'popup-star-gift-info-snackbar',
        appendTo: containerEl,
        // * over the popup where the window has less room above it than the styles lift the hint by
        from: containerEl.getBoundingClientRect().top < 56 ? 'top' : 'bottom',
        duration: 5000,
        ...params
      });
    }

    let stickerContainer!: HTMLDivElement;
    onMount(() => {
      if(isEditableUniqueGift) {
        context.managers.appGiftsManager.getStarGiftOptions().catch(() => {})
      }

      wrapSticker({
        doc: sticker,
        div: stickerContainer,
        width: 120,
        height: 120,
        play: !upgradeAnimation,
        needFadeIn: !!upgradeAnimation,
        middleware: middleware
      })
    })

    let confetti!: ConfettiRef;
    const releasedByPeerId = gift._ === 'starGiftUnique' && gift.released_by ? getPeerId(gift.released_by) : undefined;

    const content = (
      <div class={`popup-star-gift-info-container ${gift._ === 'starGiftUnique' ? 'is-collectible' : ''}`}>
        <ConfettiContainer ref={confetti} />
        <MediaHeader
          class="popup-star-gift-info-header"
          onBackdrop={gift._ === 'starGiftUnique'}
        >
          {gift._ === 'starGiftUnique' && collectibleAttributes && (
            <MediaHeader.Backdrop>
              <StarGiftBackdrop
                backdrop={collectibleAttributes.backdrop}
                patternEmoji={collectibleAttributes.pattern.document as MyDocument}
              />
            </MediaHeader.Backdrop>
          )}
          <MediaHeader.Sticker
            size={120}
            class={!upgradeAnimationComplete() ? 'hide' : undefined}
            ref={stickerContainer}
          />
          {upgradeAnimation && !upgradeAnimationComplete() && collectibleAttributes && (
            <UpgradeAnimation
              preview={upgradeAnimation}
              actualModel={collectibleAttributes.model}
              actualBackdrop={collectibleAttributes.backdrop}
              onReady={() => setUpgradeAnimationStarted(true)}
              onComplete={() => setUpgradeAnimationComplete(true)}
              confetti={confetti}
            />
          )}
          {isListed() && (() => {
            const quote = resalePrice();
            return quote && (
              <button class="popup-star-gift-info-change-price" onClick={() => handleSell(true)}>
                {paymentsWrapExactPrice(quote.amount, quote.currency)}
              </button>
            );
          })()}
          <ButtonIconTsx
            class="popup-star-gift-info-close"
            icon="close"
            aria-label={I18n.format('Close', true)}
            onClick={() => context.hide()}
          />
          {gift._ === 'starGiftUnique' && (
            <ButtonMenuToggleTsx
              class="popup-star-gift-info-menu-toggle"
              icon="more"
              buttonOptions={{ariaLabel: 'MultiAccount.More'}}
              direction="bottom-left"
              buttons={[
                ...giftPinMenuButtons(
                  () => {
                    const listed = props.listed();
                    return listed === undefined ? undefined : !!(listed?.saved ?? saved)?.pFlags.pinned_to_top;
                  },
                  () => isEditableUniqueGift,
                  (pinned) => {
                    const giftInput = props.listed()?.input ?? input;
                    if(ownerPeerId === undefined || !giftInput) return;
                    // Prefer the input returned by the owner's gift list. The gift notice can refer to it by a different address.
                    context.managers.appGiftsManager.togglePinnedGift(giftInput, ownerPeerId, pinned).then(() => {
                      context.hide();
                    }, (err) => toastError(err as ApiError, 'pin gift error', context.managers));
                  }
                ),
                {
                  icon: 'tag_alt',
                  text: 'StarGiftChangePrice',
                  verify: () => isEditableUniqueGift && isListed(),
                  onClick: () => handleSell(true)
                },
                {
                  icon: 'tag_alt',
                  text: 'StarGiftOffer.CreateOffer',
                  verify: () => gift.offer_min_stars !== undefined,
                  onClick: () => showCreateStarGiftOfferPopup({
                    gift: myGift,
                    onFinish: (res) => res === 'created' && context.hide()
                  })
                },
                {
                  icon: 'image',
                  text: 'GiftThemesSetIn',
                  verify: () => !!gift.pFlags.theme_available &&
                    [gift.owner_id, gift.host_id].some((peer) => peer && getPeerId(peer) === rootScope.myId),
                  onClick: handleSetAsTheme
                },
                {
                  icon: 'forward',
                  text: 'ShareFile',
                  onClick: handleShare
                },
                {
                  icon: 'link',
                  text: 'CopyLink',
                  onClick: () => {
                    copyTextToClipboard('https://t.me/nft/' + gift.slug);
                    toastNew({langPackKey: 'LinkCopied'});
                  }
                }
              ]}
            />
          )}

          <MediaHeader.Title>
            {gift._ === 'starGift' ?
              i18n(isUnavailable ? 'StarGiftUnavailableTitle' : isIncoming ? 'StarGiftReceivedTitle' : 'StarGiftTitle') :
              gift.title
            }
          </MediaHeader.Title>

          <Show when={gift._ ==='starGift'}>
            {isUnavailable ? (
              <MediaHeader.Subtitle color="danger">
                {i18n('StarGiftUnavailableSubtitle')}
              </MediaHeader.Subtitle>
            ) : (
              <div class="popup-star-gift-info-price">
                <StarsStar />
                {starsValue}
              </div>
            )}
            {isIncoming && !isConverted && saved?.convert_stars !== undefined && (
              <MediaHeader.Subtitle>
                {i18n('StarGiftReceivedSubtitle', [saved.convert_stars])}
                {' '}
                <a href="https://telegram.org/blog/telegram-stars" target="_blank">
                  {i18n('StarGiftReceivedSubtitleLink')}
                </a>
              </MediaHeader.Subtitle>
            )}
          </Show>

          {gift._ === 'starGiftUnique' && (
            <MediaHeader.Subtitle class="popup-star-gift-info-collectible-number">
              {
                releasedByPeerId !== undefined ?
                  <I18nTsx
                    key="StarGiftCollectibleNumWithAuthor"
                    args={[
                      upgradeAnimation ? (
                        <AnimatedCollectibleNumber targetNumber={gift.num} started={upgradeAnimationStarted()} />
                      ) : numberThousandSplitter(gift.num, ','),
                      <PeerTitleTsx
                        peerId={releasedByPeerId}
                        username
                        onClick={() => openPeer(releasedByPeerId)}
                      />
                    ]}
                  /> :
                  <I18nTsx
                    key="StarGiftCollectibleNum"
                    args={[
                      upgradeAnimation ? (
                        <AnimatedCollectibleNumber targetNumber={gift.num} started={upgradeAnimationStarted()} />
                      ) : numberThousandSplitter(gift.num, ',')
                    ]}
                  />
              }
            </MediaHeader.Subtitle>
          )}

          {isEditableUniqueGift && (
            <div class="popup-star-gift-info-actions">
              <Button.Tile
                noRipple
                class="popup-star-gift-info-action"
                icon="gem_transfer_filled"
                text="StarGiftTransfer"
                onClick={handleTransfer}
              />
              <Button.Tile
                noRipple
                class="popup-star-gift-info-action"
                icon={isWearing() ? 'crownoff_filled' : 'crown_filled'}
                text={isWearing() ? 'StarGiftWearStop' : 'StarGiftWear'}
                onClick={() => {
                  const managers = bindManagersToSession(rootScope.managers);
                  if(ownerPeerId === undefined) return;
                  if(isWearing()) {
                    if(ownerPeerId === rootScope.myId) {
                      managers.appUsersManager.updateEmojiStatus({_: 'emojiStatusEmpty'});
                    } else {
                      managers.appChatsManager.updateEmojiStatus(
                        ownerPeerId.toChatId(),
                        {_: 'emojiStatusEmpty'}
                      ).catch(() => {
                        toastNew({langPackKey: 'Error.AnError'});
                      });
                    }
                  } else {
                    openStarGiftWear(myGift, ownerPeerId)
                  }
                }}
              />
              <Button.Tile
                noRipple
                class="popup-star-gift-info-action"
                icon={isListed() ? 'tag_alt_crossed_filled' : 'tag_alt_filled'}
                text={isListed() ? 'StarGiftUnlistButton' : 'StarGiftSell'}
                onClick={() => handleSell()}
              />
            </div>
          )}
        </MediaHeader>

        <div class="popup-star-gift-info-table">
          <Table
            content={tableContent()}
            footer={tableFooter()}
            cellClass="popup-star-gift-info-table-cell"
            footerClass={gift._ === 'starGiftUnique' ? 'popup-star-gift-info-footer-unique' : undefined}
          />
        </div>

        {canSave && (
          <div class="popup-star-gift-info-hint">
            {saved.pFlags.unsaved ? i18n('StarGiftHiddenHint') : i18n('StarGiftVisibleHint')}
            {' '}
            <a href="#" onClick={toggleGiftHidden}>
              {i18n(saved.pFlags.unsaved ? 'StarGiftVisibleShowLink' : 'StarGiftVisibleHideLink')}
            </a>
          </div>
        )}

        {saved?.pFlags.name_hidden && (
          <div class="popup-star-gift-info-hint">
            {i18n('StarGiftHiddenSender')}
          </div>
        )}
      </div>
    );

    return (
      <>
        <PopupElement.Body>{content}</PopupElement.Body>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            confirm
            class={classNames(
              isResale() && 'popup-star-gift-info-resale-button',
              hasResaleSubtitle() && 'popup-footer-button-twoline popup-star-gift-info-resale-button-twoline'
            )}
            callback={handleConfirm}
          >
            {confirmContent()}
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </>
    );
  }

  (async() => {
    const managers = bindManagersToSession(rootScope.managers);
    const session = getManagersSession(managers);
    const raw = myGift.raw;
    const ownerId = myGift.ownerId;
    const canManagePromise = ownerId !== undefined ? getCanManagePeerGifts(ownerId) : Promise.resolve(false);
    // Read pin state from the owner's list. A gift notice lacks it, and an earlier list entry can be stale after a pin on another device.
    let listed: Pick<MyStarGift, 'saved' | 'input'> | null | undefined = null;
    let listedPromise: Promise<Pick<MyStarGift, 'saved' | 'input'> | null> = Promise.resolve(null);
    if(raw._ === 'starGiftUnique') {
      listed = undefined;
      listedPromise = canManagePromise.then((canManage) => canManage && ownerId !== undefined ? managers.appGiftsManager.getSavedGiftBySlug(raw.slug, ownerId) : null)
      .catch((): null => null)
      .then((answer) => (listed = answer ?? null));
    }
    const [value, canManageGifts] = await Promise.all([
      raw._ === 'starGiftUnique' ? rootScope.managers.appGiftsManager.getGiftValue(raw.slug).catch((): null => null) : Promise.resolve(null),
      canManagePromise
    ]);
    if(cancelled || isSessionLeaving(session)) {
      return;
    }

    createPopup(() => (
      <PopupElement
        managers={managers}
        class="popup-star-gift-info"
        closable
        show={show()}
        containerProps={{ref: (element) => containerEl = element}}
        old
      >
        <Inner value={value} canManageGifts={canManageGifts} listed={() => listed} listedPromise={listedPromise} />
      </PopupElement>
    ));
  })();

  return handle;
}
