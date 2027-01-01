import {createMemo, createResource, createSignal, onCleanup, Show} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {Theme, UserFull, WallPaper, WallPaperSettings} from '@layer';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {FakeBubbles} from '@components/chat/bubbles/fakeBubbles';
import {BubbleLayout} from '@components/chat/bubbles/bubbleLayout';
import {getChatBackgroundFromFullPeer, isSameWallPaper} from '@components/chat/chatTheme';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import Section from '@components/section';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import RangeSettingSelector from '@components/rangeSettingSelector';
import {toastNew} from '@components/toast';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import themeController from '@helpers/themeController';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import copy from '@helpers/object/copy';
import throttle from '@helpers/schedulers/throttle';
import classNames from '@helpers/string/classNames';
import noop from '@helpers/noop';
import {GrowHeightReveal} from '@helpers/solid/animations';
import {useObserveResize} from '@hooks/useObserveResize';
import type {ScrollableContextValue} from '@components/scrollable2';
import {useFullPeer} from '@stores/fullPeers';
import {useAppConfig} from '@stores/appState';
import I18n, {i18n} from '@lib/langPack';
import {I18nTsx} from '@helpers/solid/i18n';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {AppManagers} from '@lib/managers';
import {isRebuildingHotHost} from '@helpers/hotModule';
import pickerStyles from '@components/popups/chatWallPaper.module.scss';
import serviceStyles from '@components/chat/bubbles/service.module.scss';
import styles from '@components/popups/chatWallPaperPreview.module.scss';

const DEFAULT_DIMMING = 50;

export type ChatWallPaperPreviewOptions = {
  peerId: PeerId,
  wallPaper: WallPaper,
  fromMessageId?: number,
  upload?: boolean,
  managers?: AppManagers,
  onApplied?: () => void
};

function ForWhom(props: {
  name: string,
  managers: AppManagers,
  onChoice: (choice?: 'me' | 'both') => void
}) {
  let chosen = false;
  const choose = (choice: 'me' | 'both') => {
    chosen = true;
    props.onChoice(choice);
  };

  return (
    <PopupElement class={styles.forWhom} managers={props.managers} closable onClose={() => chosen || props.onChoice()}>
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title title="ApplyWallpaperForThisChat" />
      </PopupElement.Header>
      <PopupElement.Footer>
        <PopupElement.FooterButton langKey="ApplyWallpaperForMe" callback={() => choose('me')} />
        <PopupElement.FooterButton
          langKey="ApplyWallpaperForMeAndPeer"
          langArgs={[props.name]}
          iconRight={rootScope.premium ? undefined : 'premium_lock'}
          callback={() => {
            if(!rootScope.premium) {
              hotReloadGuard.showPremiumPopup({feature: 'wallpapers'});
              return false;
            }

            choose('both');
          }}
        />
      </PopupElement.Footer>
    </PopupElement>
  );
}

export async function chooseChatWallPaperForWhom(peerId: PeerId, managers: AppManagers) {
  const session = getManagersSession(managers);
  const name = await getPeerTitle({peerId, plainText: true, onlyFirstName: true});
  if(isSessionLeaving(session)) {
    return;
  }

  return new Promise<'me' | 'both' | void>((resolve) => {
    createPopup(() => <ForWhom name={name} managers={managers} onChoice={resolve} />);
  });
}

export function discardPickedWallPaper(wallPaper: WallPaper, managers: AppManagers) {
  const {slug} = wallPaper as WallPaper.wallPaper;
  // * a no-op once it has been uploaded; refused once the tab is on another account, which is fine
  managers.appDocsManager.discardWallPaperUpload(wallPaper.id).catch(noop);
  ChatBackgroundStore.deleteBackgroundUrlFromCache({slug});
  ChatBackgroundStore.deleteBackgroundUrlFromCache({slug, blur: true});
}

function WallPaperPreview(options: ChatWallPaperPreviewOptions & {managers: AppManagers}) {
  const {peerId, fromMessageId, upload, managers} = options;
  // * a copy: what comes from the full peer store is a proxy the worker can't take, and changes later
  const wallPaper = copy(unwrap(options.wallPaper));
  const slug = (wallPaper as WallPaper.wallPaper).slug;
  const settings: WallPaperSettings = wallPaper.settings || {_: 'wallPaperSettings', pFlags: {}};
  const isImage = wallPaper._ === 'wallPaper' && !wallPaper.pFlags.pattern;

  const fullPeer = useFullPeer(peerId);
  const [starsAmount] = createResource(() => {
    return fromMessageId || peerId === rootScope.myId ?
      0 :
      managers.appPeersManager.getStarsAmount(peerId).catch((): number => 0);
  });
  const [isNight, setIsNight] = createSignal(themeController.isNight());
  const [section, setSection] = createSignal<HTMLElement>();
  let scrollable: ScrollableContextValue | undefined;
  // the dimming comes and goes with the night, and the line over the button with what no longer fits
  useObserveResize(() => section()!, () => scrollable?.onSizeChange());
  const [blur, setBlur] = createSignal(!!settings.pFlags.blur);
  const [drawnBlur, setDrawnBlur] = createSignal(blur());
  const [dimming, setDimming] = createSignal(settings.intensity ?? DEFAULT_DIMMING);
  const [drawnDimming, setDrawnDimming] = createSignal(dimming());
  const drawDimming = throttle(setDrawnDimming, 100);

  const theme = createMemo(() => {
    const current = themeController.getTheme();
    const appTheme = themeController.isNightThemeName(current.name) === isNight() ?
      current :
      themeController.getTheme(isNight() ? 'night' : 'day');
    const chatTheme = getChatBackgroundFromFullPeer(fullPeer()).theme as Theme;
    if(!chatTheme) {
      return appTheme;
    }

    return appTheme === current ? chatTheme : {...chatTheme, name: appTheme.name} as unknown as Theme;
  });

  const getSettings = (dimmingValue: number, blurValue: boolean): WallPaperSettings => {
    const adjustedSettings: WallPaperSettings = {...settings, pFlags: {...settings.pFlags}};
    if(isImage) {
      setBooleanFlag(adjustedSettings.pFlags, 'blur', blurValue);
      adjustedSettings.intensity = dimmingValue;
    }

    return adjustedSettings;
  };

  const drawn = createMemo((): WallPaper => ({...wallPaper, settings: getSettings(drawnDimming(), drawnBlur())} as WallPaper));

  let blurredUpload: Promise<void>;
  let blurChange = 0;
  const onBlurChange = async(value: boolean) => {
    setBlur(value);
    const change = ++blurChange;
    if(value && upload) {
      await (blurredUpload ??= Promise.resolve(ChatBackgroundStore.getBackground({slug})).then(async(url) => {
        const blurred = await ChatBackgroundStore.blurWallPaperImage(url);
        if(!disposed) ChatBackgroundStore.setBackgroundUrlToCache({slug, url: blurred, blur: true});
      }));
    }

    if(change === blurChange) setDrawnBlur(value);
  };

  let closed = false, disposed = false;
  onCleanup(() => {
    disposed = true;
  });

  const apply = async() => {
    const paper = {...wallPaper, settings: getSettings(dimming(), blur())} as WallPaper;
    const current = unwrap((fullPeer() as UserFull.userFull)?.wallpaper);
    if(!upload && current && isSameWallPaper(current, paper)) {
      options.onApplied?.();
      return;
    }

    let forBoth = false;
    if(!fromMessageId && !useAppConfig().premium_purchase_blocked && peerId !== rootScope.myId) {
      const choice = await chooseChatWallPaperForWhom(peerId, managers);
      if(!choice || closed) return false;
      forBoth = choice === 'both';
    }

    let uploaded: WallPaper;
    if(upload) {
      try {
        uploaded = await managers.appDocsManager.uploadWallPaper(wallPaper.id, {forChat: true, settings: paper.settings});
      } catch(err) {
        console.error('chat wallpaper: cannot upload', err);
        if(!closed) toastNew({langPackKey: 'Error.AnError'});
        return;
      }

      if(closed) {
        return;
      }
    }

    // * the popups go first, and the chat takes the wallpaper once they are gone: drawing it there (a picture
    // * to decode, to blur) would hold up their fade, and a timer would take them away in one frame instead
    applyOnClose = () => {
      managers.appThemesManager.setChatWallPaper(peerId, {
        wallPaper: uploaded ? {...uploaded, settings: paper.settings} as WallPaper : paper,
        forBoth,
        fromMessageId,
        justUploaded: !!uploaded
      }).catch((err) => {
        console.error('chat wallpaper: cannot apply', err);
        toastNew({langPackKey: 'Error.AnError'});
      });
    };

    options.onApplied?.();
  };
  let applyOnClose: () => void;

  return (
    <PopupElement
      class={pickerStyles.popup}
      managers={managers}
      closable
      onClose={() => closed = true}
      onCloseAfterTimeout={() => applyOnClose?.()}
    >
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title title="WallpaperPreview" />
        {/* * one glyph, lit while it is pressed, as the app's other toggles in a header */}
        <ButtonIconTsx
          class={classNames(styles.night, isNight() && 'active')}
          icon="darkmode"
          aria-label={I18n.format('DarkMode', true)}
          aria-pressed={isNight()}
          onClick={() => setIsNight(!isNight())}
        />
      </PopupElement.Header>
      <PopupElement.Body>
        <PopupElement.Scrollable contextRef={(ref) => scrollable = ref}>
          <FakeBubbles class={styles.preview} contentClass={styles.messages} theme={theme()} wallPaper={drawn()}>
            <Show when={!starsAmount.loading}>
              <div class={classNames(serviceStyles.text, styles.service)}>
                {fromMessageId || peerId === rootScope.myId || starsAmount() ?
                  <I18nTsx key="Date.Today" /> :
                  <I18nTsx key="ChatBackgroundHint" args={<PeerTitleTsx peerId={peerId} onlyFirstName />} />}
              </div>
            </Show>
            <BubbleLayout text={I18n.format('BackgroundColorSinglePreviewLine3', true)} tail group="single" />
            <BubbleLayout text={I18n.format('BackgroundPreviewLooksGood', true)} tail out group="single" />
          </FakeBubbles>
          <Show when={isImage}>
            <Section ref={setSection} noShadow noMarginBottom>
              <Row>
                <Row.CheckboxFieldToggle>
                  <CheckboxFieldTsx
                    name="wallpaper-blur"
                    checked={blur()}
                    toggle
                    onChange={onBlurChange}
                  />
                </Row.CheckboxFieldToggle>
                <Row.Title>{i18n('BackgroundBlurred')}</Row.Title>
              </Row>
              <GrowHeightReveal when={isNight()} appear={false}>
                <RangeSettingSelector
                  textLeft={i18n('WallpaperDimming')}
                  textRight={(value) => value + '%'}
                  step={1}
                  value={dimming()}
                  minValue={0}
                  maxValue={100}
                  onChange={(value) => {
                    setDimming(value);
                    drawDimming(value);
                  }}
                />
              </GrowHeightReveal>
            </Section>
          </Show>
        </PopupElement.Scrollable>
      </PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton langKey="ApplyWallpaperForThisChat" callback={apply} preloader />
      </PopupElement.Footer>
    </PopupElement>
  );
}

export default function showChatWallPaperPreviewPopup(options: ChatWallPaperPreviewOptions) {
  const managers = bindManagersToSession(options.managers || rootScope.managers);
  createPopup(() => {
    onCleanup(() => {
      // a hot update opens it again with the same upload
      if(options.upload && !(import.meta.hot && isRebuildingHotHost())) discardPickedWallPaper(options.wallPaper, managers);
    });
    return <WallPaperPreview {...options} managers={managers} />;
  });
}
