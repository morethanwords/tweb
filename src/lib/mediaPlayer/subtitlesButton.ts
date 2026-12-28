import {ButtonMenuSync, type ButtonMenuItemOptions} from '@components/buttonMenu';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {getDictationLanguageName} from '@components/chat/dictation/languageNames';
import createSubmenuTrigger from '@components/createSubmenuTrigger';
import type {ChoiceDropdownMenuProps} from '@components/searchableDropdownMenu';
import Icon from '@components/icon';
import Modes from '@config/modes';
import contextMenuController from '@helpers/contextMenuController';
import {isKeyboardClick} from '@helpers/dom/clickEvent';
import setMenuItemChecked from '@helpers/dom/setMenuItemChecked';
import ListenerSetter from '@helpers/listenerSetter';
import {pinObjectURL} from '@helpers/objectUrl';
import {readStoredChoice, removeStored, storeChoice} from '@helpers/storedChoice';
import {getDictationModelLanguages} from '@lib/dictation/dictationEngine';
import {getDictationCandidates} from '@lib/dictation/dictationLanguages';
import {isOnDeviceSpeechAvailable, onSpeechToTextAvailabilityChange} from '@lib/dictation/speechAvailability';
import {getBaseLanguage, getBases, getTinyAsrVariants} from '@lib/dictation/tinyasr/catalog';
import I18n, {_i18n, i18n, type LangPackKey} from '@lib/langPack';
import {ButtonMenuItemWithAuxiliaryText} from '@lib/mediaPlayer/qualityLevelsSwitchButton';
import type {SubtitleSource} from '@lib/mediaPlayer/subtitleAudio';
import {resetSubtitlePosition} from '@lib/mediaPlayer/subtitlePosition';

const ENABLED_KEY = 'tweb-subtitle-enabled';

const COLORS: Record<string, LangPackKey> = {
  white: 'ColorWhite', black: 'ColorBlack', yellow: 'ColorYellow', cyan: 'ColorCyan',
  lime: 'ColorGreen', pink: 'ColorPink', red: 'ColorRed', blue: 'ColorBlue'
};
const FONTS: Record<string, LangPackKey> = {
  'var(--font-regular)': 'Chat.Input.Editor.Button.StyleDefault',
  'serif': 'Video.Subtitles.Serif',
  'var(--font-monospace)': 'KeyboardShortcuts.Action.Monospace'
};

async function choices(props: ChoiceDropdownMenuProps) {
  const {ChoiceDropdownMenu} = await import('@components/searchableDropdownMenu');
  const menu = new ChoiceDropdownMenu();
  menu.classList.add('ckin__cc-options');
  menu.feedProps(props);
  return menu;
}

function subtitleAppearance(layer: HTMLElement) {
  const color = (value: string) => {
    const label = i18n(COLORS[value]);
    label.classList.add('ckin__cc-color');
    label.style.setProperty('--swatch', value);
    return label;
  };
  const font = (value: string) => {
    const label = i18n(FONTS[value]);
    label.style.fontFamily = value;
    return label;
  };
  const percent = (value: string) => `${value}%`;
  const setting = (
    name: string, title: LangPackKey, icon: Icon, values: string[], initial: string,
    label: (value: string) => string | HTMLElement = percent
  ) => {
    const key = `tweb-subtitle-${name}`;
    const current = layer.ownerDocument.createElement('bdi');
    let selected = readStoredChoice(key, values, initial);
    const apply = (value: string) => {
      selected = value;
      current.replaceChildren(label(value));
      if(name === 'size') layer.style.setProperty('--subtitle-scale', String(+value / 100));
      else layer.style.setProperty(`--subtitle-${name}`, name.endsWith('-opacity') ? percent(value) : value);
    };
    apply(selected);
    const item = () => createSubmenuTrigger({
      options: {icon, regularText: ButtonMenuItemWithAuxiliaryText(title, current) as HTMLElement},
      direction: 'left-end',
      level: 3,
      createSubmenu: () => choices({
        items: values.map((value) => ({value, label: label(value)})),
        selected,
        select: (value) => {
          storeChoice(key, value);
          apply(value);
        }
      })
    });
    const reset = () => {
      removeStored(key);
      apply(initial);
    };
    return {item, reset};
  };
  const opacity = ['25', '50', '75', '100'];
  return [
    setting('size', 'Video.Subtitles.Size', 'fontsize', ['75', '100', '125', '150', '200'], '100'),
    setting('font', 'MediaEditor.Font', 'media_font', Object.keys(FONTS), 'var(--font-regular)', font),
    setting('color', 'Video.Subtitles.TextColor', 'colorize', Object.keys(COLORS), 'white', color),
    setting('text-opacity', 'Video.Subtitles.TextOpacity', 'contrast', opacity, '100'),
    setting('background', 'Video.Subtitles.Background', 'fontframe', Object.keys(COLORS), 'black', color),
    setting('background-opacity', 'Video.Subtitles.BackgroundOpacity', 'contrast', ['0', ...opacity], '75')
  ];
}

function languageName(tag: string) {
  return tag ? getDictationLanguageName(tag) : I18n.format('SpeechToText.AutoDetect', true);
}

function languageChoices() {
  const own = new Set(getBases(getDictationCandidates()));
  const rank = (tag: string) => +own.has(getBaseLanguage(tag));
  const languages = getDictationModelLanguages().flatMap(getTinyAsrVariants)
  .map((value) => ({value, label: languageName(value)}))
  .sort((a, b) => rank(b.value) - rank(a.value) || a.label.localeCompare(b.label));
  return [{value: '', label: languageName('')}, ...languages];
}

export function createSubtitlesButton(
  video: HTMLVideoElement,
  wrapper: HTMLElement,
  source: SubtitleSource,
  getDuration: () => number,
  // Takes the focus when the button or the caption held it and speech recognition is gone.
  focusFallback: HTMLElement,
  onMenuToggle?: (open: boolean) => void
) {
  if(typeof AudioDecoder === 'undefined' || typeof VTTCue === 'undefined') return;
  const listenerSetter = new ListenerSetter();
  // The reader fetches the URL again for every segment, for as long as the button is there.
  if(typeof source === 'string') listenerSetter.addCleanup(pinObjectURL(source));
  const layer = video.ownerDocument.createElement('div');
  layer.className = 'ckin__subtitle-layer';
  const status = video.ownerDocument.createElement('div');
  status.className = 'ckin__subtitles';
  status.setAttribute('role', 'status');
  layer.append(status);
  let language = '';
  const appearance = subtitleAppearance(layer);
  let session: AbortController | undefined;
  let timeout: number | undefined;
  const canOpen = () => !destroyed && !button.classList.contains('hide');
  const toggle = () => {
    if(!canOpen()) return false;
    if(session) {
      removeStored(ENABLED_KEY);
      clear();
    } else enable();
    return true;
  };
  const enable = () => {
    storeChoice(ENABLED_KEY, '1');
    void start(true);
  };
  const toggleItem: ButtonMenuItemOptions = {
    text: 'Video.Subtitles',
    emptyIcon: true,
    onClick: toggle
  };
  const languageValue = video.ownerDocument.createElement('bdi');
  const languages = createSubmenuTrigger({
    options: {icon: 'language', regularText: ButtonMenuItemWithAuxiliaryText('AccountSettings.Language', languageValue) as HTMLElement},
    direction: 'right-end',
    createSubmenu: () => choices({
      items: languageChoices(),
      selected: language,
      select: (tag) => {
        if(session && language === tag) return;
        language = tag;
        enable();
      }
    })
  });
  let openedByKey = false;
  const prepareMenu = (menu: HTMLElement) => {
    menu.classList.add('ckin__cc-menu');
    if(!Modes.a11y) return;
    // Scaling into view under a stationary cursor fires mouseenter over another setting.
    menu.addEventListener('mouseenter', (e) => {
      if(openedByKey) e.stopPropagation();
    }, true);
    menu.addEventListener('pointermove', () => openedByKey = false);
  };
  const styles = createSubmenuTrigger({
    options: {icon: 'brush', text: 'ChatTips.Appearance'},
    direction: 'right-end',
    createSubmenu: ({middleware}) => {
      const settings = appearance.map(({item}) => item());
      const menu = ButtonMenuSync({
        buttons: [...settings, {
          separator: true,
          icon: 'undo',
          text: 'Video.Subtitles.Reset',
          onClick: () => appearance.forEach(({reset}) => reset())
        }]
      });
      prepareMenu(menu);
      menu.classList.add('ckin__cc-options');
      settings.forEach((item) => item.onOpen?.());
      middleware.onClean(() => settings.forEach((item) => item.dispose?.()));
      return menu;
    }
  });
  const renderState = () => {
    button.classList.toggle('is-enabled', !!session);
    button.setAttribute('aria-pressed', String(!!session));
    languageValue.textContent = languageName(language);
    if(!toggleItem.element) return;
    setMenuItemChecked(toggleItem.element, !!session);
    toggleItem.element.querySelector('.btn-menu-item-icon')?.replaceWith(Icon(session ? 'checkboxon' : 'checkboxempty', 'btn-menu-item-icon'));
  };
  let destroyed = false;
  const button = ButtonMenuToggle({
    icon: ' default__button ckin__cc',
    buttonOptions: {noRipple: true, ariaLabel: 'Video.Subtitles'},
    listenerSetter,
    direction: 'top-left',
    floatingDirection: 'top-end',
    buttons: [toggleItem, languages, styles, {
      separator: true,
      icon: 'undo',
      text: 'Video.Subtitles.ResetPosition',
      verify: () => !!layer.style.getPropertyValue('--subtitle-x'),
      onClick: () => resetSubtitlePosition(layer)
    }],
    canOpen,
    onOpenBefore: (e) => {
      openedByKey = Modes.a11y && isKeyboardClick(e);
    },
    onOpen: (_, menu) => {
      onMenuToggle?.(true);
      prepareMenu(menu);
      renderState();
      languages.onOpen?.();
      styles.onOpen?.();
    },
    onClose: () => onMenuToggle?.(false)
  });
  _i18n(button, 'Video.Subtitles', undefined, 'title');
  button.setAttribute('aria-keyshortcuts', 'C');
  renderState();
  const ready = () => button.removeAttribute('aria-busy');
  const clear = () => {
    const focused = Modes.a11y && !destroyed && layer.contains(layer.ownerDocument.activeElement);
    clearTimeout(timeout);
    session?.abort();
    session = undefined;
    ready();
    renderState();
    status.replaceChildren();
    layer.remove();
    if(focused) button.focus();
  };
  const fail = (message: HTMLElement) => {
    clear();
    wrapper.append(layer);
    // A live region is read out for what changes in it once it is in the page, not for what it came with.
    timeout = window.setTimeout(() => {
      status.replaceChildren(message);
      timeout = window.setTimeout(clear, 3500);
    });
  };
  let wasAvailable: boolean | undefined;
  const update = () => {
    const available = isOnDeviceSpeechAvailable();
    if(available === wasAvailable) return;
    wasAvailable = available;
    const active = button.ownerDocument.activeElement;
    const focused = Modes.a11y && !available && !!active &&
      (button.contains(active) || layer.contains(active) || contextMenuController.isInMenuOpenedFrom(active, button));
    button.classList.toggle('hide', !available);
    wrapper.classList.toggle('has-subtitles-button', available);
    if(!available) {
      contextMenuController.closeIfOpenedFrom(button);
      clear();
      if(focused) focusFallback.focus({preventScroll: true});
    } else if(readStoredChoice(ENABLED_KEY, ['1'])) void start();
  };
  update();
  listenerSetter.addCleanup(onSpeechToTextAvailabilityChange(update));
  const dispose = () => {
    destroyed = true;
    contextMenuController.closeIfOpenedFrom(button);
    listenerSetter.removeAll();
    wrapper.classList.remove('has-subtitles-button');
    button.remove();
    clear();
  };
  async function start(explicit = false) {
    clear();
    const {signal} = session = new AbortController();
    renderState();
    button.setAttribute('aria-busy', 'true');
    wrapper.append(layer);
    try {
      const {startSubtitles} = await import('@lib/mediaPlayer/subtitles');
      if(!signal.aborted) await startSubtitles({video, source, getDuration, label: button.title, language, explicit, signal, status, ready, fail, cancel: clear});
    } catch{
      if(!signal.aborted) fail(i18n('Transcription.ErrorOnDevice'));
    }
  }
  return {element: button, toggle, dispose};
}
