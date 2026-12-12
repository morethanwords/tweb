import I18n, {LangPackKey} from '@lib/langPack';
import highlightText from '@helpers/dom/textHighlight';
import contextMenuController from '@helpers/contextMenuController';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {getMiddleware, Middleware} from '@helpers/middleware';
import type Scrollable from '@components/scrollable';
import type SliderSuperTab from '@components/sliderTab';

const HIGHLIGHT_CLASS = 'is-settings-highlighted';
const HIGHLIGHT_DURATION = 1600;
/** Rows behind a manager round-trip (privacy values, sessions) render late. */
const WAIT_TIMEOUT = 3000;
/** A control is flashed whole, the way tdesktop flashes a settings button. */
const ANCHOR_SELECTOR = '.row, .checkbox-field, .radio-field, .btn-menu-item';

/** The lookup is by language key (every `i18n()` label registers in `I18n.weakMap`), so it works in any language. */
const findLabel = (container: HTMLElement, key: LangPackKey) => {
  for(const element of Array.from(container.querySelectorAll<HTMLElement>('.i18n'))) {
    if((I18n.weakMap.get(element) as I18n.IntlElement)?.key === key) return element;
  }
};

type HighlightOptions = {
  root: HTMLElement,
  middleware?: Middleware,
  scrollable?: Scrollable
};

export function flashControl(control: HTMLElement, middleware: Middleware) {
  control.classList.add(HIGHLIGHT_CLASS);
  const fade = setTimeout(() => control.classList.remove(HIGHLIGHT_CLASS), HIGHLIGHT_DURATION);
  middleware.onClean(() => clearTimeout(fade));
}

function onLabel(key: LangPackKey, options: HighlightOptions, use: (label: HTMLElement) => void) {
  const {root} = options;
  const middleware = options.middleware || getMiddleware().get();

  const found = findLabel(root, key);
  if(found) {
    use(found);
    return;
  }

  const observer = new MutationObserver(() => {
    const label = findLabel(root, key);
    if(!label && middleware()) return;

    observer.disconnect();
    clearTimeout(timeout);
    if(label) use(label);
  });

  observer.observe(root, {childList: true, subtree: true});
  const timeout = setTimeout(() => observer.disconnect(), WAIT_TIMEOUT);
  middleware.onClean(() => {
    observer.disconnect();
    clearTimeout(timeout);
  });
}

export function highlightControl(key: LangPackKey, options: HighlightOptions) {
  const {scrollable} = options;
  const middleware = options.middleware || getMiddleware().get();

  onLabel(key, options, (label) => {
    if(!middleware()) return;

    const row = label.closest(ANCHOR_SELECTOR) as HTMLElement;
    const target = row || label;

    if(scrollable?.container.contains(target)) {
      scrollable.scrollIntoViewNew({element: target, position: 'center'});
    }

    if(row) {
      flashControl(row, middleware);
      return;
    }

    const painted = highlightText({container: label, match: {type: 'quote', text: label.textContent}});
    const fade = setTimeout(() => painted.fadeOut(), HIGHLIGHT_DURATION);
    middleware.onClean(() => {
      clearTimeout(fade);
      painted.dispose();
    });
  });
}

/** Puts the caret in the field labelled `key`: pointing at an input is typing in it. */
export function focusControl(key: LangPackKey, options: HighlightOptions) {
  const middleware = options.middleware || getMiddleware().get();

  onLabel(key, options, (label) => {
    const input = label.closest('.input-field')?.querySelector<HTMLElement>('.input-field-input');
    if(input && middleware()) {
      placeCaretAtEnd(input);
    }
  });
}

export function highlightMenuControl(toggle: HTMLElement, key: LangPackKey) {
  if(!toggle) {
    return;
  }

  if(!toggle.classList.contains('menu-open')) {
    // the pointer is nowhere near it, so it must survive the first move
    contextMenuController.keepNextOpenOnMouseMove();
    simulateClickEvent(toggle);
  }

  // the menu is appended to the body, and only once it has opened
  highlightControl(key, {root: document.body});
}

export function highlightSettingsEntry(tab: SliderSuperTab, key: LangPackKey, root = tab.container) {
  return highlightControl(key, {
    root,
    middleware: tab.middlewareHelper.get(),
    scrollable: tab.scrollable
  });
}
