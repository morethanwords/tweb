import {batch, createEffect, createMemo, createResource, createSignal, For, on, onCleanup, Show, untrack} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import Button from '@components/buttonTsx';
import {toastNew} from '@components/toast';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import I18n, {LangPackKey} from '@lib/langPack';
import Modes from '@config/modes';
import rootScope from '@lib/rootScope';
import bindManagersToAccount, {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {AppManagers} from '@lib/managers';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {buildTelegramUserQrUrl} from '@helpers/qrCode/paintQrCode';
import {useObserveResize} from '@hooks/useObserveResize';
import {getMiddleware} from '@helpers/middleware';
import {flashControl} from '@lib/settingsSearch/highlight';
import {createExportActions, ExportCopyButton, ExportShareSaveButtons} from '@components/popups/myQrCode/exportButtons';
import classNames from '@helpers/string/classNames';
import {insetClipPath} from '@helpers/dom/boxGeometry';
import liteMode from '@helpers/liteMode';
import {lerp} from '@helpers/lerp';
import noop from '@helpers/noop';
import {nodeFrame} from '@helpers/schedulers';
import {useMediaSizes} from '@helpers/mediaSizes';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {Chat, InputSavedStarGift, ShareTheme, ShareThemeBackdropOption, User} from '@layer';
import {backdropGradient, backdropToCss} from '@components/popups/myQrCode/backdrop';
import {Caption} from '@components/popups/myQrCode/caption';
import {QrCard} from '@components/popups/myQrCode/card';
import {backdropColors} from '@components/popups/myQrCode/colors';
import exportImage from '@components/popups/myQrCode/exportImage';
import {PatternField} from '@components/popups/myQrCode/field';
import {ExpiryPill, FeePill} from '@components/popups/myQrCode/feePill';
import createQrLink from '@components/popups/myQrCode/linkState';
import createLayerStack from '@components/popups/myQrCode/layerStack';
import {BUILT_IN_BACKDROPS, usableBackdrops} from '@components/popups/myQrCode/backdropTable';
import {buildPhoneUrl, linkCaption} from '@components/popups/myQrCode/link';
import {Rect} from '@components/popups/myQrCode/fieldNodes';
import {openLayout, PILL_GAP, SHEET_BOTTOM, SHEET_INSET, sheetHeightFor, surfaceGeometry} from '@components/popups/myQrCode/layout';
import {appearanceToShareTheme, Appearance, giftToInput, isDefaultBackdrop, shareThemeToAppearance, ThemeEmoji, themeEmojiKey, withBackdrop, waitsForServedId, withEmojiToggled, withGift} from '@components/popups/myQrCode/theme';
import {createThemeSaver, getHeldTheme} from '@components/popups/myQrCode/themeSaver';
import {ColorsPanel} from '@components/popups/myQrCode/colorsPanel';
import {ChosenEmojiStrip, EmojiPanel} from '@components/popups/myQrCode/emojiPanel';
import {preloadAppliedEmoji} from '@components/popups/myQrCode/emojiPresets';
import {GiftsLayout, GiftsPanel, giftsSheetHeight, ThemeGift} from '@components/popups/myQrCode/giftsPanel';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {showPremiumGiftsToast} from '@components/popups/myQrCode/premiumToast';
import {OPEN_MS, revealOpening, sampledKeyframes, SHEET_CLOSE_MS, SHEET_EASING, SHEET_OPEN_MS, sheetEase} from '@components/popups/myQrCode/reveal';
import styles from '@components/popups/myQrCode.module.scss';

const WAVE_MS = 600;
const WAVE_EASING = 'cubic-bezier(.2, .65, .35, 1)';
const WAVE_OVERSHOOT = 60;
const ISLAND_FADE_MS = 90;
const SHEET_CONTENT_RISE = 14, SHEET_CONTENT_OUT_MS = 170;
const SHEET_FADE_MS = 200;

type WaveOrigin = {x: number, y: number, width: number, height: number};

function Backdrop(props: {
  css: () => string,
  colorsKey: () => string,
  origin: () => WaveOrigin,
  ringColor: () => string,
  wave: () => boolean
}) {
  const host = (<div class={styles.backdrop} />) as HTMLDivElement;

  const reveal = (layer: HTMLElement) => {
    if(!untrack(props.wave) || !liteMode.isAvailable('motion')) return;
    const {x, y, width, height} = untrack(props.origin);
    const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + WAVE_OVERSHOOT;
    const timing: KeyframeAnimationOptions = {duration: WAVE_MS, easing: WAVE_EASING};

    const ring = document.createElement('div');
    ring.className = styles.waveRing;
    Object.assign(ring.style, {
      left: x - radius + 'px',
      top: y - radius + 'px',
      width: radius * 2 + 'px',
      height: radius * 2 + 'px'
    });
    ring.style.setProperty('--wave-color', untrack(props.ringColor));
    host.append(ring);
    ring.animate([
      {transform: 'scale(0)', opacity: .38},
      {opacity: .38, offset: .38},
      {transform: 'scale(1)', opacity: 0}
    ], timing).finished.finally(() => ring.remove());

    return layer.animate({
      clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`]
    }, timing);
  };
  const stack = createLayerStack(host, {keepCovered: true});
  onCleanup(() => stack.destroy());
  let shownKey: string;

  createEffect(() => {
    const css = props.css(), key = props.colorsKey();
    if(!css) return;

    if(stack.current && key === shownKey) {
      stack.current.style.backgroundImage = css;
      return;
    }

    shownKey = key;
    const layer = document.createElement('div');
    layer.style.backgroundImage = css;
    stack.set(layer, {instant: !stack.current, reveal});
  });

  return host;
}

function fadedIn(popup: HTMLElement) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      popup.removeEventListener('transitionend', onEnd);
      resolve();
    };
    const onEnd = (event: TransitionEvent) => event.target === popup && event.propertyName === 'opacity' && done();
    const timer = window.setTimeout(done, parseFloat(getComputedStyle(popup).transitionDuration) * 1000 + 100);
    popup.addEventListener('transitionend', onEnd);
  });
}

function MyQrCodePopup(props: {
  managers: AppManagers,
  peerId: PeerId,
  peer: User.user,
  title: string,
  shareTheme?: ShareTheme,
  canEdit?: boolean,
  highlightShare?: boolean
}) {
  const {managers, peerId, peer} = props;
  const mediaSizes = useMediaSizes();
  const isSelf = peerId === rootScope.myId;

  /* The theme: the cached one at once, the served one when it comes. What was chosen here stands in its place until
     the server has had it (and a moment after, `getHeldTheme`), so a full peer that left before the save does not undo it. */
  const account = getCurrentAccount();
  const accountManagers = bindManagersToAccount(rootScope.managers, account);
  const [shareTheme, setShareTheme] = createSignal(props.shareTheme);
  // once the user has chosen here, the server's theme no longer replaces what is shown, for as long as the screen is
  // open (`QrShareServer.themeChangedByUser`)
  let changedByUser = false;
  const showServedTheme = async() => {
    const theme = await managers.appProfileManager.getCachedShareTheme(peerId);
    if(!changedByUser && !saver.hasPending && !getHeldTheme(account, peerId)) setShareTheme(theme);
  };

  subscribeOn(rootScope)('peer_full_update', (updated) => {
    if(updated === peerId) showServedTheme();
  });
  managers.appProfileManager.getProfileByPeerId(peerId).catch(noop);

  const [backdrops] = createResource(() => managers.appProfileManager.getShareThemeBackdrops().catch((): ShareThemeBackdropOption[] => undefined));
  const palette = createMemo(() => usableBackdrops(backdrops()));
  const appearance = createMemo(() => shareThemeToAppearance(shareTheme(), palette()));
  const colors = createMemo(() => backdropColors(appearance().backdrop));

  const username = createMemo(() => getPeerActiveUsernames(peer)[0]);
  const own = createQrLink({managers, peer: peer as User.user, enabled: isSelf});
  const url = createMemo(() => {
    if(own.enabled) return own.url();
    if(username()) return buildTelegramUserQrUrl(username());
    if(peerId.isUser()) return buildPhoneUrl(peer.phone ?? '');
    return `https://t.me/c/${peerId.toChatId()}`;
  });

  const caption = createMemo<Caption | undefined>(() => {
    if(own.enabled) return own.caption();
    if(username()) return linkCaption('username', username());
    if(peerId.isUser() && peer.phone) return linkCaption('phone', peer.phone);
    return {text: props.title.toUpperCase(), kind: 'name'};
  });

  const [size, setSize] = createSignal({width: 0, height: 0});
  let surfaceElement: HTMLDivElement;
  useObserveResize(() => surfaceElement, (entry) => {
    const {width, height} = entry.contentRect;
    setSize({width: Math.round(width), height: Math.round(height)});
  });

  const ready = () => size().width > 0;
  const pillShown = () => own.fee.visible() || own.kind() === 'contact';
  const surface = createMemo(() => surfaceGeometry(size().width, size().height, {captioned: !!caption(), pill: pillShown()}));
  const cardRect = createMemo<Rect>(() => {
    const {width, card, cardTop} = surface();
    return {left: (width - card.width) / 2, top: cardTop, width: card.width, height: card.height};
  });
  const gradient = createMemo(() => backdropGradient(colors(), surface()));

  const saver = createThemeSaver({
    account,
    peerId,
    save: ({theme, shown}) => accountManagers.appProfileManager.setShareTheme(peerId, theme, shown),
    onError: () => toastNew({langPackKey: 'Error.AnError'})
  });

  let lastColor: Appearance;
  createEffect(() => {
    const current = appearance();
    if(current.kind !== 'gift') {
      lastColor = {kind: isDefaultBackdrop(current.backdrop) ? 'default' : 'color', backdrop: current.backdrop, backdropId: current.backdropId, emojis: []};
    }
  });

  let waitsForIds = false;
  const commit = (next: Appearance, giftInput?: InputSavedStarGift) => {
    changedByUser = true;
    const list = palette();
    if(waitsForServedId(next) && list !== BUILT_IN_BACKDROPS) {
      next = withBackdrop(next, list, list.find((option) => option.name === next.backdrop.name));
    }

    const toSave = appearanceToShareTheme(next, giftInput);
    waitsForIds = waitsForServedId(next);
    if(waitsForIds) {
      setShareTheme(toSave.shown);
      saver.cancel();
    } else if(toSave) {
      setShareTheme(toSave.shown);
      saver.schedule(toSave);
    } else if(next.kind === 'gift') {
      setShareTheme({_: 'shareThemeGift', stargift: next.gift});
      saver.cancel();
    }
  };

  createEffect(on(palette, (list) => {
    if(!waitsForIds || list === BUILT_IN_BACKDROPS) return;
    const current = untrack(appearance);
    commit(withBackdrop(current, list, list.find((option) => option.name === current.backdrop.name)));
  }, {defer: true}));

  const saveWhenServed = () => {
    if(!waitsForIds) return;
    const waiting = untrack(appearance);
    saver.sendWhenReady(untrack(shareTheme), accountManagers.appProfileManager.getShareThemeBackdrops().then((served) => {
      const list = usableBackdrops(served);
      if(list === BUILT_IN_BACKDROPS) return;
      return appearanceToShareTheme(withBackdrop(waiting, list, list.find((option) => option.name === waiting.backdrop.name)));
    })).catch(noop);
  };

  const pickBackdrop = (option?: ShareThemeBackdropOption) => commit(withBackdrop(appearance(), palette(), option));
  const toggleEmoji = (emoji: ThemeEmoji) => commit(withEmojiToggled(appearance(), emoji, lastColor ?? withBackdrop(appearance(), palette())));
  const pickEmoji = (docId: DocId) => toggleEmoji({documentId: docId});
  const pickGift = ({gift, input}: ThemeGift) => {
    if(appearance().kind === 'gift' && appearance().gift?.id === gift.id) {
      commit(lastColor ?? withBackdrop(appearance(), palette()));
      return;
    }

    const next = withGift(gift);
    if(next) commit(next, giftToInput(gift, isSelf, input));
  };

  type PanelId = 'colors' | 'emoji' | 'gifts';
  const PANELS: {id: PanelId, icon: Icon, iconClass: string, title: LangPackKey}[] = [
    {id: 'colors', icon: 'colorize', iconClass: styles.iconColors, title: 'QRCode.Colors'},
    {id: 'emoji', icon: 'smile', iconClass: styles.iconEmoji, title: 'Emoji'},
    {id: 'gifts', icon: 'gift', iconClass: styles.iconGifts, title: 'StarGiftTitle'}
  ];
  const [panel, setPanel] = createSignal<PanelId>();
  const [shownPanel, setShownPanel] = createSignal<PanelId>();
  const [visited, setVisited] = createSignal<PanelId[]>([]);
  const buttons: {[id in PanelId]?: HTMLElement} = {};
  let sheetElement: HTMLDivElement;

  const panelTitle = () => {
    const shown = PANELS.find((item) => item.id === panel());
    return shown && I18n.format(shown.title, true);
  };

  const fullSheetHeight = createMemo(() => sheetHeightFor(size().height, size().width));
  const sheetSize = createMemo(() => ({width: size().width - 2 * SHEET_INSET, height: fullSheetHeight()}));
  const [giftsLayout, setGiftsLayout] = createSignal<GiftsLayout>();
  const sheetHeight = createMemo(() => {
    const full = fullSheetHeight();
    const gifts = shownPanel() === 'gifts' && giftsSheetHeight(giftsLayout(), sheetSize().width);
    return gifts ? Math.min(full, Math.round(gifts)) : full;
  });
  const cardLayout = createMemo(() => panel() ? openLayout({...surface(), pillExtra: 0}, sheetHeight()) : undefined);

  const navigationItem: NavigationItem = {
    type: 'dropdown',
    onPop: () => {
      closePanel(true);
    }
  };

  let islandElement: HTMLDivElement;
  let morph: Animation[] = [], closeTimer: number;
  // the card moves for a panel over its transition, and only then: the screen's geometry changing (its first measure as
  // it opens, a pill or a caption that comes later, a resize) puts it in its place at once
  const [cardMoving, setCardMoving] = createSignal(false);
  const changePanel = (id: PanelId | undefined) => batch(() => {
    setCardMoving(liteMode.isAvailable('motion'));
    setPanel(id);
  });
  const stopMorph = () => {
    morph.forEach((animation) => animation.cancel());
    morph = [];
  };
  const finishClose = () => {
    stopMorph();
    if(!panel()) setShownPanel(undefined);
  };
  createEffect(on(() => !!panel(), (open, wasOpen) => {
    if(open === !!wasOpen) return;
    clearTimeout(closeTimer);
    if(!liteMode.isAvailable('motion') || !islandElement) {
      stopMorph();
      if(!open) closeTimer = window.setTimeout(finishClose, liteMode.isAvailable('animations') ? SHEET_FADE_MS : 0);
      return;
    }

    const sheet = sheetElement.getBoundingClientRect(), island = islandElement.getBoundingClientRect();
    const islandShape = insetClipPath(island, sheet, '20px');
    const sheetShape = 'inset(0px round 28px)';
    const from = morph.length ? getComputedStyle(sheetElement).clipPath : open ? islandShape : sheetShape;
    const content = sheetElement.querySelector<HTMLElement>(`[data-panel="${untrack(shownPanel)}"]`);
    stopMorph();
    if(open) {
      morph.push(
        sheetElement.animate({clipPath: [from, sheetShape]}, {duration: SHEET_OPEN_MS, easing: SHEET_EASING}),
        sheetElement.animate({opacity: [0, 1]}, {duration: ISLAND_FADE_MS}),
        islandElement.animate({opacity: [1, 0]}, {duration: ISLAND_FADE_MS, fill: 'forwards'})
      );
      if(content) morph.push(content.animate(sampledKeyframes((u) => {
        const shown = Math.min(1, sheetEase(u) / 0.8);
        return {opacity: shown, transform: `translateY(${(1 - shown) * SHEET_CONTENT_RISE}px)`};
      }), SHEET_OPEN_MS));
      morph[0].finished.then(stopMorph, noop);
      return;
    }

    if(content) morph.push(content.animate(sampledKeyframes((u) => ({opacity: (1 - u) ** 1.7})), {duration: SHEET_CONTENT_OUT_MS, fill: 'forwards'}));
    const handover = {duration: SHEET_CLOSE_MS, fill: 'forwards'} as const;
    const shape = sheetElement.animate({clipPath: [from, islandShape]}, {...handover, easing: SHEET_EASING});
    morph.push(
      shape,
      sheetElement.animate({opacity: [1, 1, 0], offset: [0, 0.6, 1]}, handover),
      islandElement.animate({opacity: [0, 0, 1], offset: [0, 0.6, 1]}, handover)
    );
    shape.finished.then(finishClose, noop);
  }, {defer: true}));

  function closePanel(fromNavigation?: boolean) {
    const opened = panel();
    if(!opened) return;

    changePanel(undefined);
    if(!fromNavigation) appNavigationController.removeItem(navigationItem);
    if(Modes.a11y) buttons[opened]?.focus();
  }

  const togglePanel = (id: PanelId) => {
    if(panel() === id) {
      closePanel();
      return;
    }

    if(id === 'gifts' && !rootScope.premium) {
      showPremiumGiftsToast();
      return;
    }

    const wasOpen = !!panel();
    batch(() => {
      setVisited((all) => all.includes(id) ? all : [...all, id]);
      setShownPanel(id);
      changePanel(id);
    });
    if(!wasOpen) appNavigationController.pushItem(navigationItem);
    if(Modes.a11y) {
      nodeFrame(sheetElement, () => {
        const target = sheetElement.querySelector<HTMLElement>(`[data-panel="${id}"] [aria-pressed="true"]`) || sheetElement.querySelector<HTMLElement>(`[data-panel="${id}"] button`);
        target?.focus();
      });
    }
  };

  const onSurfacePointerDown = (event: PointerEvent) => {
    if(!panel()) return;
    const target = event.target as HTMLElement;
    if(target.closest(`.${styles.sheet}, .${styles.island}, .${styles.control}, .${styles.close}`)) return;
    closePanel();
  };

  onCleanup(() => {
    appNavigationController.removeItem(navigationItem);
    clearTimeout(closeTimer);
  });

  if(props.canEdit) preloadAppliedEmoji(managers);

  let getQr: () => HTMLCanvasElement | undefined = noop as any;
  let getField: () => HTMLCanvasElement | undefined = noop as any;
  let cached: {key: string, qr: HTMLCanvasElement, field: HTMLCanvasElement | undefined, image: Promise<Blob>};

  const makeImage = () => {
    const qr = getQr(), field = getField();
    if(!qr) return;

    const a = appearance();
    const key = [url(), a.kind, a.backdropId, a.gift?.id, a.emojis.map(themeEmojiKey).join(), colors().ink, caption()?.text, size().width, size().height].join('|');
    if(cached?.key === key && cached.qr === qr && cached.field === field) return cached.image;

    const image = exportImage({
      surface: surface(),
      gradient: gradient(),
      ink: colors().ink,
      shadow: colors().shadow,
      caption: caption(),
      qr,
      field
    });
    cached = {key, qr, field, image};
    return image;
  };

  const exportActions = createExportActions({
    makeImage,
    url,
    fileName: () => username() || props.title,
    expires: own.expires,
    expiringToast: () => own.fee.isExpiring() ? 'QRCode.NoPaid.Toast.Expiring' : 'QRCode.LinkExpiring'
  });

  const colorsKey = () => [colors().center, colors().mid, colors().edge, colors().vertical].join();
  const cardMiddle = () => cardRect().top + (cardLayout()?.shift ?? 0) + surface().card.height * (cardLayout()?.scale ?? 1) / 2;
  let cardPlace: HTMLDivElement;

  // Android keeps the free-minute code on screen only. While a mode change is pending, the visible QR still belongs to the previous mode.
  const exportAway = () => !!panel() || own.fee.mode() === 'temporary' || own.fee.pending();

  let shareButton: HTMLElement;
  if(props.highlightShare) {
    const middleware = getMiddleware();
    onCleanup(() => middleware.destroy());
    createEffect(on(ready, (isReady) => {
      if(isReady) flashControl(shareButton, middleware.get());
    }, {defer: true}));
  }

  const label = () => `${I18n.format('QRCode.Title', true)}: ${props.title}, ${url()}`;

  const [introStart, setIntroStart] = createSignal<number>();
  const [opened, setOpened] = createSignal<number>();
  const growControls = () => {
    const controls = [
      ...surfaceElement.querySelectorAll<HTMLElement>(`.${styles.close}, .${styles.copy}, .${styles.bar} .${styles.control}, .${styles.island}`),
      ...[...cardPlace.children].slice(1) as HTMLElement[]
    ].filter((element) => getComputedStyle(element).visibility !== 'hidden');
    return Promise.all(controls.map((element) => element.animate(sampledKeyframes((u) => {
      const x = revealOpening(u);
      return {opacity: x, transform: `scale(${lerp(0.85, 1, x)})`};
    }), {duration: OPEN_MS}).finished));
  };

  const onShow = () => {
    const now = performance.now();
    if(!liteMode.isAvailable('motion')) {
      batch(() => {
        setIntroStart(0);
        setOpened(now);
      });
      return;
    }

    // the code builds once the screen has faded in: half of the build is in its first tenth, which a screen still
    // fading in would hide
    fadedIn(surfaceElement.closest<HTMLElement>('.popup')).then(() => setIntroStart(performance.now()));
    growControls().then(() => setOpened(performance.now()), noop);
  };

  return (
    <PopupElement
      managers={managers}
      class={classNames(styles.popup, mediaSizes.isMobile && styles.fullscreen)}
      containerClass={styles.popupContainer}
      containerProps={{'aria-label': I18n.format('QRCode.Title', true)}}
      closable
      show={ready()}
      onShow={onShow}
      onClose={() => {
        saver.flush();
        saveWhenServed();
      }}
    >
      <div
        ref={surfaceElement}
        class={styles.surface}
        onPointerDown={onSurfacePointerDown}
        style={{
          '--qr-foreground': colors().foreground,
          '--qr-control': colors().control,
          '--qr-mid': colors().mid,
          '--qr-ink': colors().ink,
          '--qr-on-foreground': colors().foreground === '#ffffff' ? colors().ink : '#ffffff'
        }}
      >
        <Backdrop
          css={() => ready() ? backdropToCss(gradient()) : ''}
          colorsKey={colorsKey}
          origin={() => ({x: size().width / 2, y: cardMiddle(), width: size().width, height: size().height})}
          ringColor={() => `color-mix(in oklab, ${colors().center} 45%, #fff)`}
          wave={() => changedByUser}
        />
        <PatternField
          appearance={appearance}
          width={() => size().width}
          height={() => size().height}
          focus={() => ({x: size().width / 2, y: cardMiddle()})}
          opened={opened}
          canDrag={(target) => !panel() && !target.closest(`.${styles.cardPlace}, .${styles.sheet}, .${styles.island}, .${styles.control}, .${styles.close}`)}
          fieldRef={(get) => { getField = get; }}
        />
        <div
          ref={cardPlace}
          class={classNames(styles.cardPlace, cardMoving() && styles.cardPlaceMoving)}
          onTransitionEnd={(event) => event.target === event.currentTarget && setCardMoving(false)}
          style={{
            left: cardRect().left + 'px',
            // the card's top is a part of the transform, so that it moves with the compositor, not by layout
            transform: `translateY(${cardRect().top + (cardLayout()?.shift ?? 0)}px) scale(${cardLayout()?.scale ?? 1})`
          }}
        >
          <QrCard
            geometry={() => surface().card}
            ink={() => colors().ink}
            shadow={() => colors().shadow}
            url={url}
            caption={caption}
            label={label}
            introStart={introStart}
            qrRef={(get) => { getQr = get; }}
          />
          <Show when={own.fee.visible()} fallback={own.kind() === 'contact' && <ExpiryPill away={!!panel()} left={own.left} top={surface().card.height + PILL_GAP} />}>
            <FeePill away={!!panel()} fee={own.fee} top={surface().card.height + PILL_GAP} foreground={() => colors().foreground} />
          </Show>
        </div>
        <PopupElement.CloseButton class={styles.close} />
        <Show when={props.canEdit}>
          <div
            class={classNames(styles.sheet, panel() && styles.sheetOpen, !panel() && shownPanel() && styles.sheetClosing)}
            inert={Modes.a11y && !panel() && !!shownPanel()}
            ref={sheetElement}
            id="qr-sheet"
            role="region"
            aria-label={panelTitle()}
            style={{height: sheetHeight() + 'px', bottom: SHEET_BOTTOM + 'px', 'inset-inline': SHEET_INSET + 'px'}}
          >
            <For each={visited()}>
              {(id) => (
                <div class={styles.sheetPanel} data-panel={id} hidden={shownPanel() !== id}>
                  {id === 'colors' && (
                    <ColorsPanel
                      backdrops={palette}
                      selectedId={() => appearance().kind === 'gift' ? undefined : appearance().backdropId}
                      onPick={pickBackdrop}
                    />
                  )}
                  {id === 'emoji' && (
                    <>
                      <EmojiPanel
                        managers={managers}
                        emojis={() => appearance().emojis}
                        size={sheetSize}
                        onPick={pickEmoji}
                      />
                      <ChosenEmojiStrip managers={managers} emojis={() => appearance().emojis} onRemove={toggleEmoji} />
                    </>
                  )}
                  {id === 'gifts' && (
                    <GiftsPanel
                      managers={managers}
                      ownerId={peerId}
                      isSelf={isSelf}
                      selected={() => appearance().kind === 'gift' ? appearance().gift : undefined}
                      width={() => sheetSize().width}
                      onPick={pickGift}
                      onBrowse={isSelf ? () => hotReloadGuard.showSendGiftPopup({peerId, category: 'Collectibles'}) : undefined}
                      onLayout={setGiftsLayout}
                    />
                  )}
                </div>
              )}
            </For>
          </div>
          <div ref={islandElement} class={classNames(styles.island, panel() && styles.islandAway)} role="group" aria-label={I18n.format('QRCode.Title', true)}>
            <For each={PANELS}>
              {(item) => (
                <Button.Icon
                  ref={(element) => buttons[item.id] = element}
                  class={classNames('btn-icon', styles.control, item.iconClass)}
                  icon={item.icon}
                  aria-label={I18n.format(item.title, true)}
                  aria-expanded={panel() === item.id}
                  aria-controls="qr-sheet"
                  onClick={() => togglePanel(item.id)}
                />
              )}
            </For>
          </div>
        </Show>
        <ExportCopyButton actions={exportActions} class={classNames(styles.control, styles.copy, styles.iconCopy, exportAway() && styles.controlAway)} />
        <div class={styles.bar}>
          <ExportShareSaveButtons actions={exportActions} class={classNames(styles.control, exportAway() && styles.controlAway)} shareClass={styles.iconShare} saveClass={styles.iconSave} groupClass={styles.barGroup} shareRef={(element) => shareButton = element} />
        </div>
      </div>
    </PopupElement>
  );
}

/**
 * Opens the QR-code popup. Defaults to the current user (the Settings entry); pass a `peerId` to show another peer's
 * QR (the PeerProfile username and public link rows).
 */
export default async function showMyQrCodePopup(peerId: PeerId = rootScope.myId, options?: {highlightShare?: boolean}) {
  const managers = bindManagersToSession(rootScope.managers);
  const [peer, cachedTheme, title, canEdit] = await Promise.all([
    peerId === rootScope.myId ? managers.appUsersManager.getSelf() : managers.appPeersManager.getPeer(peerId),
    managers.appProfileManager.getCachedShareTheme(peerId),
    getPeerTitle({peerId, plainText: true}),
    canEditShareTheme(managers, peerId)
  ]);
  if(!peer) return;

  createPopup(() => (
    <MyQrCodePopup
      managers={managers}
      peerId={peerId}
      peer={peer as User.user}
      title={title}
      shareTheme={getHeldTheme(getCurrentAccount(), peerId) ?? cachedTheme}
      canEdit={canEdit}
      highlightShare={options?.highlightShare}
    />
  ));
}

async function canEditShareTheme(managers: AppManagers, peerId: PeerId) {
  if(peerId === rootScope.myId) return true;
  if(peerId.isUser()) return false;

  const chatId = peerId.toChatId();
  const [chat, canChangeInfo] = await Promise.all([
    managers.appChatsManager.getChat(chatId) as Promise<Chat>,
    managers.appChatsManager.hasRights(chatId, 'change_info')
  ]);
  return chat?._ === 'channel' && canChangeInfo && !!getPeerActiveUsernames(chat)[0];
}
