import {Accessor, createEffect, createResource, on, onCleanup, Ref} from 'solid-js';
import {ScrollableX} from '@components/scrollable';
import {AppBackgroundTab} from '@components/sidebarLeft/tabs/background';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import {attachPickerGrid} from '@helpers/dom/attachListNavigation';
import findUpClassName from '@helpers/dom/findUpClassName';
import ListenerSetter from '@helpers/listenerSetter';
import createMiddleware from '@helpers/solid/createMiddleware';
import {IS_SAFARI} from '@environment/userAgent';
import {DEFAULT_THEME} from '@config/state';
import {blendWallpaperForTinted, getCloudThemeWallpaper} from '@config/themePresets';
import {BaseTheme, Theme} from '@layer';
import rootScope from '@lib/rootScope';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import themeController from '@helpers/themeController';
import liteMode from '@helpers/liteMode';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import wrapStickerEmoji from '@components/wrappers/stickerEmoji';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapSticker from '@components/wrappers/sticker';
import {MyDocument} from '@appManagers/appDocsManager';
import {avatarNew} from '@components/avatarNew';
import Icon from '@components/icon';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import noop from '@helpers/noop';
import createSerializedQueue from '@helpers/createSerializedQueue';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import useBaseTheme from '@hooks/useBaseTheme';

export type ChatThemesPickerItem = {
  id: string,
  theme?: Theme,
  sticker?: MyDocument,
  emoticon?: string,
  label?: LangPackKey,
  takenBy?: PeerId
};

type ThemeItem = {
  container: HTMLElement;
  item: ChatThemesPickerItem;
  player?: LottiePlayer;
  wallPaperContainers: {[key in BaseTheme['_']]?: HTMLElement};
  disposers: (() => void)[];
};

const AVAILABLE_BASE_THEMES: Set<BaseTheme['_']> = new Set([
  'baseThemeClassic',
  'baseThemeNight',
  'baseThemeDay',
  'baseThemeTinted'
]);

// Inverse of themeController's `themeNameToBaseTheme`. The virtual theme below
// pins its `name` so that applyTheme's internal `getThemeSettings` —
// which re-derives the base via `getBaseThemeForName(name)` — lands back on the
// single entry we hand it. Pinning a bare 'day'/'night' only works for the
// classic/night bases (the popup's only two), because getBaseThemeForName('day')
// is 'baseThemeClassic' and ('night') is 'baseThemeNight'. For Day/Light/Tinted
// bases (which General Settings uses) that lookup misses the entry and applyTheme
// throws reading `accent_color` off undefined — so map base → its own name.
const BASE_THEME_TO_THEME_NAME: {[k in BaseTheme['_']]?: string} = {
  baseThemeClassic: 'day',
  baseThemeNight: 'night',
  baseThemeDay: 'light',
  baseThemeTinted: 'tinted'
};

const EMOTICON_SIZE = 28 * 1.75;

export function pinThemeToBase(theme: Theme, base: BaseTheme['_']): Theme {
  const isNight = base === 'baseThemeNight' || base === 'baseThemeTinted';
  const entry = theme.settings?.find((s) => s.base_theme._ === base) ??
    theme.settings?.find((s) => s.base_theme._ === (isNight ? 'baseThemeNight' : 'baseThemeClassic')) ??
    theme.settings?.[0];
  // After fallback, use the selected entry's base in the name so `applyTheme` resolves back to it.
  const effectiveBase = entry?.base_theme._ ?? base;
  return {
    ...theme,
    name: BASE_THEME_TO_THEME_NAME[effectiveBase] ?? (isNight ? 'night' : 'day'),
    settings: entry ? [entry] : theme.settings
  } as unknown as Theme;
}

export type ChatThemesPickerProps = {
  selectedId: () => string;
  onSelect: (theme: Theme, item: ChatThemesPickerItem) => void;
  items?: Accessor<ChatThemesPickerItem[]>;
  blendTinted?: boolean;
  loadMoreAfter?: () => string | undefined;
  onLoadMore?: () => void;
  baseTheme?: () => BaseTheme['_'];
  recenterOnBaseChange?: boolean;
  class?: string;
  ref?: Ref<HTMLDivElement>;
  onReady?: () => void;
  shownWhenReady?: boolean;
};

export default function ChatThemesPicker(props: ChatThemesPickerProps) {
  const middleware = createMiddleware().get();
  const managers = bindManagersToSession(rootScope.managers);

  const themesMap = new Map<HTMLElement, ThemeItem>();
  const tilesById = new Map<string, ThemeItem>();
  let lastOnFrameNo: ((frameNo: number) => void) | undefined;

  const appBaseTheme = useBaseTheme();
  const getBaseTheme = (): BaseTheme['_'] => props.baseTheme?.() ?? appBaseTheme();

  const applyThemeOnItem = (themeItem: ThemeItem) => {
    const theme = themeItem.item.theme;
    if(!theme) {
      return;
    }

    const base = getBaseTheme();
    const isNight = base === 'baseThemeNight' || base === 'baseThemeTinted';
    themeController.applyTheme(pinThemeToBase(theme, base), themeItem.container);

    const previous = themeItem.container.querySelector('.background-item');
    previous?.remove();

    const wallPaperContainer = themeItem.wallPaperContainers[base] ??
      themeItem.wallPaperContainers[isNight ? 'baseThemeNight' : 'baseThemeClassic'];
    if(wallPaperContainer) {
      themeItem.container.prepend(wallPaperContainer);
    }
  };

  const scrollable = new ScrollableX(null);
  scrollable.container.classList.add('themes-container');
  scrollable.container.setAttribute('role', 'toolbar');
  scrollable.container.setAttribute('aria-label', I18n.format('ColorTheme', true));
  const detachPickerGrid = attachPickerGrid(scrollable.container, '.theme-container', (container) => {
    const item = themesMap.get(container)?.item;
    if(item?.label) return I18n.format(item.label, true);
    return item?.theme?.emoticon || item?.theme?.title || I18n.format('ThemeDay', true);
  });

  const setActive = (container: HTMLElement, active: boolean) => {
    container.classList.toggle('active', active);
    container.setAttribute('aria-pressed', String(active));
  };
  if(!props.shownWhenReady) {
    scrollable.container.style.opacity = '0';
    scrollable.container.style.transition = 'opacity .2s ease';
  }

  const [themesPromise] = createResource(() => props.items ? undefined : managers.appThemesManager.getThemes());
  const items = (): ChatThemesPickerItem[] => {
    if(props.items) {
      return props.items();
    }

    const themes = themesPromise();
    if(!themes) {
      return;
    }

    const defaultThemes = themes.filter((theme) => theme.pFlags.default);
    defaultThemes.unshift(DEFAULT_THEME);
    return defaultThemes.map((theme) => ({id: String(theme.id ?? ''), theme}));
  };

  const buildTile = async(item: ChatThemesPickerItem) => {
    const container = document.createElement('div');
    const themeItem: ThemeItem = {container, item, wallPaperContainers: {}, disposers: []};
    const {theme} = item;
    themesMap.set(container, themeItem);
    tilesById.set(item.id, themeItem);

    const themeId = String(theme?.id ?? '');
    const isCurated = themeId === '' || themeId.startsWith('preset:');
    const blend = props.blendTinted !== false && !isCurated;

    // * a tile does not wait for its wallpaper: the colours show at once, and a pattern comes over them once it is
    // * downloaded (`addWallPaper`) - right after signing in, the strip waited seconds for the patterns
    theme?.settings
    .filter((themeSettings) => AVAILABLE_BASE_THEMES.has(themeSettings.base_theme._))
    .forEach((themeSettings) => {
      const shouldBlend = themeSettings.base_theme._ === 'baseThemeTinted' && blend && themeSettings.wallpaper;
      const wp = shouldBlend ? blendWallpaperForTinted(themeSettings.wallpaper, themeSettings.accent_color) : getCloudThemeWallpaper(theme, themeSettings);
      const result = AppBackgroundTab.addWallPaper(wp, undefined, themeSettings.base_theme._);
      if(!result) return;
      themeItem.wallPaperContainers[themeSettings.base_theme._] = result.container;
      themeItem.disposers.push(result.dispose);
    });

    if(theme && !themeItem.wallPaperContainers['baseThemeTinted'] && blend) {
      const nightEntry = theme.settings.find((s) => s.base_theme._ === 'baseThemeNight');
      if(nightEntry?.wallpaper) {
        const blendedWp = blendWallpaperForTinted(nightEntry.wallpaper, nightEntry.accent_color);
        const result = AppBackgroundTab.addWallPaper(blendedWp, undefined, 'baseThemeTinted');
        if(result) {
          themeItem.wallPaperContainers['baseThemeTinted'] = result.container;
          themeItem.disposers.push(result.dispose);
        }
      }
    }

    applyThemeOnItem(themeItem);

    setActive(container, item.id === props.selectedId());

    const loadPromises: Promise<any>[] = [];
    let emoticonContainer: HTMLElement;
    const emoticon = item.emoticon ?? theme?.emoticon;
    if(item.sticker || emoticon) {
      emoticonContainer = document.createElement('div');
      emoticonContainer.classList.add('theme-emoticon');
      const setPlayer = (player: unknown) => {
        themeItem.player = player as LottiePlayer;
      };

      if(item.sticker) {
        wrapSticker({
          doc: item.sticker,
          div: emoticonContainer,
          width: EMOTICON_SIZE,
          height: EMOTICON_SIZE,
          middleware,
          loadPromises,
          play: false,
          loop: false,
          group: 'none'
        }).then(({render}) => render).then(setPlayer, noop);
      } else {
        wrapStickerEmoji({
          div: emoticonContainer,
          width: EMOTICON_SIZE,
          height: EMOTICON_SIZE,
          emoji: emoticon,
          managers,
          loadPromises,
          middleware,
          play: false,
          group: 'none'
        }).then(({render}) => render).then(setPlayer, () => {
          emoticonContainer.classList.add('is-static');
          emoticonContainer.replaceChildren(wrapEmojiText(emoticon));
        });
      }
    }

    container.classList.add('theme-container');

    await Promise.all(loadPromises).catch(noop);

    if(item.label) {
      container.classList.add('is-empty');
      const label = i18n(item.label);
      label.classList.add('theme-label');
      container.append(label);
    }

    if(emoticonContainer) container.append(emoticonContainer);

    if(theme) {
      const bubble = document.createElement('div');
      bubble.classList.add('theme-bubble');
      const bubbleIn = bubble.cloneNode() as HTMLElement;
      bubbleIn.classList.add('is-in');
      bubble.classList.add('is-out');

      if(item.takenBy) {
        const avatar = avatarNew({
          middleware,
          peerId: item.takenBy,
          size: 16,
          isDialog: false
        });
        avatar.render();
        avatar.node.classList.add('theme-bubble-avatar');
        bubbleIn.classList.add('is-taken');
        bubbleIn.append(avatar.node, Icon('forward', 'theme-bubble-icon'));
        getPeerTitle({peerId: item.takenBy, plainText: true}).then((title) => {
          container.setAttribute('aria-description', title);
        });
      }

      container.append(bubbleIn, bubble);
    }

    return themeItem;
  };

  const disposeTile = (themeItem: ThemeItem) => {
    themeItem.container.remove();
    themeItem.disposers.forEach((dispose) => dispose());
    tilesById.delete(themeItem.item.id);
    themesMap.delete(themeItem.container);
  };

  const checkLoadMore = () => {
    const id = props.loadMoreAfter?.();
    const container = id !== undefined && tilesById.get(id)?.container;
    if(!container?.isConnected) {
      return;
    }

    const tile = container.getBoundingClientRect();
    const strip = scrollable.container.getBoundingClientRect();
    const ahead = isDocumentRTL() ? strip.left - tile.right : tile.left - strip.right;
    if(ahead < strip.width) {
      props.onLoadMore?.();
    }
  };

  let revealed = false;
  const syncTiles = async(list: ChatThemesPickerItem[]) => {
    // The tiles' emoticons come out of the animated-emoji set, which the stickers manager only
    // fetches a second after start-up. Wrapping one before then throws "no sticker" and leaves the
    // slot permanently blank — there is no retry — so wait for the set first. It is cached, so this
    // is free on every build after the first. Hit by the empty-column tip cards, which mount as
    // soon as the IM page does.
    await managers.appStickersManager.getAnimatedEmojiStickerSet().catch(noop);
    if(!middleware()) return;

    await Promise.all(list.filter((item) => !tilesById.has(item.id)).map(buildTile));
    if(!middleware()) return;

    const parent = scrollable.container;
    const ids = new Set(list.map((item) => item.id));
    tilesById.forEach((themeItem, id) => {
      if(!ids.has(id)) {
        disposeTile(themeItem);
      }
    });

    let previous: Element;
    for(const item of list) {
      const {container} = tilesById.get(item.id);
      const next = previous ? previous.nextElementSibling : parent.firstElementChild;
      if(next !== container) {
        parent.insertBefore(container, next);
      }

      previous = container;
    }

    if(!revealed) {
      revealed = true;
      if(!props.shownWhenReady) requestAnimationFrame(() => {
        scrollable.container.style.opacity = '1';
      });

      props.onReady?.();
    }

    checkLoadMore();
  };

  const syncs = createSerializedQueue();
  createEffect(on(items, (list) => {
    if(list) {
      syncs.enqueue(() => syncTiles(list)).catch(noop);
    }
  }));

  if(props.onLoadMore) {
    scrollable.onAdditionalScroll = checkLoadMore;
    scrollable.setListeners();
  }

  createEffect(() => {
    const id = props.selectedId();
    themesMap.forEach((themeItem) => setActive(themeItem.container, themeItem.item.id === id));
  });

  createEffect(on(
    getBaseTheme,
    () => {
      themesMap.forEach((themeItem) => applyThemeOnItem(themeItem));
      if(props.recenterOnBaseChange) {
        const active = scrollable.container.querySelector('.active') as HTMLElement | null;
        if(active) scrollable.scrollIntoViewNew({element: active, position: 'center', axis: 'x'});
      }
    },
    {defer: true}
  ));

  const listenerSetter = new ListenerSetter();
  attachClickEvent(scrollable.container, async(e) => {
    const container = findUpClassName(e.target, 'theme-container');
    if(!container) return;

    const themeItem = themesMap.get(container);
    if(!themeItem) return;

    props.onSelect(themeItem.item.theme, themeItem.item);
    lastOnFrameNo?.(-1);

    const {player} = themeItem;
    if(!player || !liteMode.isAvailable('motion')) return;

    if(IS_SAFARI) {
      if(player.paused) player.restart();
      return;
    }

    if(player.paused) player.stop(true);
    player.el[0].style.transform = 'scale(2)';

    const onFrameNo = lastOnFrameNo = (frameNo) => {
      if(player.maxFrame === frameNo || frameNo === -1) {
        player.el[0].style.transform = '';
        player.removeEventListener('enterFrame', onFrameNo);
        if(lastOnFrameNo === onFrameNo) lastOnFrameNo = undefined;
      }
    };

    setTimeout(() => {
      if(lastOnFrameNo !== onFrameNo) return;
      player.play();
      player.addEventListener('enterFrame', onFrameNo);
    }, 250);
  }, {listenerSetter});

  onCleanup(() => {
    scrollable.removeListeners();
    detachPickerGrid();
    listenerSetter.removeAll();
    tilesById.forEach(disposeTile);
  });

  return (
    <div
      class={props.class}
      ref={(el) => {
        el.append(scrollable.container);
        const ref = props.ref;
        if(typeof ref === 'function') (ref as (el: HTMLDivElement) => void)(el);
      }}
    />
  );
}
