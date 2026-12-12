import {getDeletedPreviews, PREVIEW_REMOVAL_EVENTS, type BootSnapshotApi, type BootSnapshotRecord} from '@lib/bootSnapshot';
import {getBootSnapshotEpoch, getEntryStylesheet, isBootSnapshotEpoch, isBootSnapshotWritable, readSnapshotLayout, MAX_SNAPSHOT_HTML, SNAPSHOT_FORMAT} from '@lib/bootSnapshot/common';
import {storeBootSnapshot} from '@lib/bootSnapshot/lock';
import {sanitizeStyleElement, getShownFolderTab, FIRST_FOLDER_TAB, HELD_LIST} from '@lib/bootSnapshot/sanitize';
import {CHAT_LIST_SELECTION_HEADER_CLASS} from '@lib/bootSnapshot/pageMarks';
import {serializeColumn, pictureToDataURL} from '@lib/bootSnapshot/serialize';
import {getAccountSession, getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import mediaSizes from '@helpers/mediaSizes';
import {isFlagOn} from '@config/modes';
import {readBootTheme} from '@helpers/bootTheme';
import debounce from '@helpers/schedulers/debounce';
import whenIdle from '@helpers/schedulers/whenIdle';
import useChatListUnreadOnly from '@stores/chatListUnreadOnly';
import {UNCONFIRMED_AUTHORIZATION_CLASS} from '@components/sidebarLeft/unconfirmedAuthorizationClass';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const DEBOUNCE = 2500;
const MIN_INTERVAL = 10000;
const IDLE_TIMEOUT = 10000;
const MAX_SIZE = 150 * 1024;
const MAX_FONTS = 6;

let writer: BootSnapshotWriter;

export function startBootSnapshotWriter(api: BootSnapshotApi) {
  writer ??= new BootSnapshotWriter(api);
}

const requestIdle = (callback: () => void) => whenIdle(callback, {timeout: IDLE_TIMEOUT, fallback: 1});

const firstFamily = (family: string) => family.split(',')[0].trim();

export function isColumnAsAtStart(column: HTMLElement) {
  // * the unread chats alone: the next start shows them all
  if(column.classList.contains('has-forum-open') || useChatListUnreadOnly()[0]()) return false;
  const main = column.querySelector('.sidebar-slider-item.item-main');
  if(!main?.classList.contains('active') || column.querySelector('.sidebar-slider-item.active:not(.item-main)')) return false;
  if(!document.getElementById('chatlist-container')?.classList.contains('active')) return false;
  // * nor while the list is held unseen till the folders are in (appDialogsManager): a snapshot of it would show none
  if(column.querySelector(HELD_LIST)) return false;
  // * nor while chats are selected, or the selection's header fades out: the next start shows the list unselected
  if(column.querySelector('.' + CHAT_LIST_SELECTION_HEADER_CLASS)) return false;
  const firstTab = column.querySelector(FIRST_FOLDER_TAB);
  if(firstTab && !firstTab.classList.contains('active')) return false;
  for(const scrollable of column.querySelectorAll<HTMLElement>('#folders-container .scrollable-y')) {
    if(scrollable.scrollTop > 0) return false;
  }

  return true;
}

/** A row the list on the screen does not know as its own, or one painting its subtitle now, is taken to show a deleted preview */
export function isDeletedPreviewShown(row: HTMLElement) {
  const deletedPreviews = getDeletedPreviews();
  const peerId = row.dataset.peerId?.toPeerId();
  const mids = peerId && deletedPreviews.get(peerId);
  if(!mids) return false;
  const xd = hotReloadGuard.appDialogsManager?.xd;
  const dom = xd?.getDialogDom(xd.getDialogKeyFromElement(row));
  const key = dom?.listEl === row && dom.lastMessageRenderKey;
  if(!key) return true;
  for(const mid of mids) {
    if(key.includes(`\x01${peerId}\x01${mid}\x01`)) return true;
  }

  deletedPreviews.delete(peerId);
  return false;
}

class BootSnapshotWriter {
  private timeout: number;
  private cancelIdle: () => void;
  private capturing: boolean;
  private changedWhileCapturing: boolean;
  private lastCaptureStart = 0;
  private lastRecord: string;
  private lastEpoch: string;
  private pictures = new Map<string, string>();
  private picturesUsed: Map<string, string>;
  private sheetsChecked = new Map<string, boolean>();
  private classes = new Set<string>();

  constructor(private api: BootSnapshotApi) {
    const column = document.getElementById('column-left');
    new MutationObserver(this.schedule).observe(column, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'src', 'style']
    });
    window.addEventListener('resize', this.schedule, {passive: true});
    rootScope.addEventListener('theme_changed', this.schedule);
    rootScope.addEventListener('language_apply', this.schedule);
    // * the snapshot is deleted on these (apiManagerProxy) and written anew even when the column looks the same
    PREVIEW_REMOVAL_EVENTS.forEach((event) => rootScope.addEventListener(event, this.schedule));
    rootScope.addEventListener('dialog_draft', this.schedule);
    this.schedule();
  }

  private schedule = debounce(() => {
    clearTimeout(this.timeout);
    if(this.capturing) {
      this.changedWhileCapturing = true;
      return;
    }

    const wait = Math.max(0, this.lastCaptureStart + MIN_INTERVAL - Date.now());
    if(wait) {
      this.timeout = window.setTimeout(this.schedule, wait);
      return;
    }

    const session = getAccountSession();
    this.cancelIdle?.();
    this.cancelIdle = requestIdle(() => {
      this.cancelIdle = undefined;
      if(session.ended) return;
      this.capturing = true;
      this.changedWhileCapturing = false;
      this.lastCaptureStart = Date.now();
      this.write().catch((err) => console.warn('[boot-snapshot] not written', err)).finally(() => {
        this.capturing = false;
        this.changedWhileCapturing && this.schedule();
      });
    });
  }, DEBOUNCE, false, true);

  private picture = (element: HTMLImageElement) => {
    const width = element.offsetWidth, height = element.offsetHeight;
    const key = `${element.currentSrc}|${width}x${height}`;
    const url = this.picturesUsed.get(key) ?? this.pictures.get(key) ?? pictureToDataURL(element, width, height);
    if(url) this.picturesUsed.set(key, url);
    return url;
  };

  /** `view` is the same for the same view in the same layout: one that changes while a snapshot is made makes it of another one */
  private getCapture(column: HTMLElement) {
    if(document.visibilityState !== 'visible' || apiManagerProxy.isLoggingOut() || !rootScope.myId) return;
    // * the question about a new sign-in over the list is asked again by the start: nothing is written while it is asked
    if(!column?.isConnected || document.body.classList.contains(UNCONFIRMED_AUTHORIZATION_CLASS) || !isColumnAsAtStart(column)) return;
    const rect = column.getBoundingClientRect();
    if(!rect.width || !rect.height || rect.left < 0 || rect.right > innerWidth + .5) return;
    const root = document.documentElement;
    const layout = {
      ...readSnapshotLayout(),
      tabs: !!getShownFolderTab(column),
      htmlClass: root.className,
      dir: root.dir,
      lang: root.lang,
      bodyClass: document.body.className
    };
    const view = JSON.stringify([
      getCurrentAccount(),
      rootScope.myId,
      layout,
      [rect.left, rect.top, rect.width, rect.height],
      column.querySelector(FIRST_FOLDER_TAB)?.textContent
    ]);
    return {rect, layout, view};
  }

  private async write() {
    const session = getAccountSession();
    // * read before capturing: a deletion from now on, in any tab, is not undone by this write (`storeBootSnapshot`)
    const epoch = getBootSnapshotEpoch();
    const column = document.getElementById('column-left');
    if(!this.getCapture(column)) return;
    const accountNumber = getCurrentAccount();
    const userId = String(rootScope.myId);
    if(await DeferredIsUsingPasscode.isUsingPasscode() || !isBootSnapshotWritable(accountNumber, userId, epoch)) return;

    const capture = this.getCapture(column);
    if(!capture) return;
    const {rect, layout} = capture;
    const {sheets, rules} = this.getStyles(column);
    // * the rest in an idle moment of its own: the two together are a long task on a slow machine
    await new Promise<void>((resolve) => requestIdle(resolve));
    // * a change meanwhile (another folder, the search, the window's size, the account) makes what was found of the styles another view's
    if(session.ended || !isBootSnapshotEpoch(epoch) ||
      this.getCapture(column)?.view !== capture.view) return;

    // * the theme the page starts with next is this one, or the snapshot would be refused for it
    const root = document.documentElement;
    const scheme = root.classList.contains('night') ? 'dark' : 'light';
    const theme = readBootTheme();
    if(theme?.scheme !== scheme) return;

    // * the rules go first, as they come before the column in the page
    // * the root's own rules (the theme's variables) are the snapshot's root's: a shadow tree has no `:root`
    const style = sanitizeStyleElement(rules
    .map((rule) => rule.selectorText.includes(':root') ? rule.cssText.replace(rule.selectorText, rule.selectorText.replace(/:root\b/g, 'html')) : rule.cssText)
    .join('\n'));
    let maxRows = Infinity, html: string;
    this.picturesUsed = new Map();
    for(let attempt = 0; attempt < 4; ++attempt) {
      const result = serializeColumn(column, {bottom: rect.bottom, maxRows, picture: this.picture, skipRow: isDeletedPreviewShown});
      html = style + result.html;
      if(html.length <= MAX_SIZE || !result.rows) break;
      maxRows = Math.max(0, Math.floor(result.rows * MAX_SIZE / html.length) - 1);
    }

    this.pictures = this.picturesUsed;
    this.picturesUsed = undefined;
    if(!html || html.length > MAX_SIZE || html.length > MAX_SNAPSHOT_HTML) return;

    const record: BootSnapshotRecord = {
      format: SNAPSHOT_FORMAT,
      version: this.api.version,
      userId,
      width: layout.width,
      dpr: layout.dpr,
      height: layout.height,
      mobile: mediaSizes.isMobile,
      sidebar: layout.sidebar,
      forcedRtl: isFlagOn('rtl'),
      scheme,
      background: theme.colors?.background || '',
      rect: {x: rect.left, y: rect.top, width: rect.width, bottom: layout.height - rect.bottom},
      dir: layout.dir === 'rtl' ? 'rtl' : 'ltr',
      lang: layout.lang,
      htmlClass: layout.htmlClass,
      htmlStyle: Array.from(root.style)
      .filter((property) => property.startsWith('--'))
      .map((property) => `${property}: ${root.style.getPropertyValue(property)}`)
      .join('; '),
      bodyClass: layout.bodyClass,
      sheets,
      fonts: this.getFonts(column),
      tabs: layout.tabs,
      html
    };

    const value = JSON.stringify(record);
    if(value === this.lastRecord && epoch === this.lastEpoch) return;

    if(apiManagerProxy.isLoggingOut() || !(await storeBootSnapshot(accountNumber, userId, value, epoch))) return;
    this.lastRecord = value;
    this.lastEpoch = epoch;
  }

  private getStyles(column: HTMLElement) {
    const classes = new Set<string>();
    for(const element of [column, ...column.querySelectorAll('*')]) {
      element.classList.forEach((name) => classes.add(name));
    }

    let hasNewClasses = false;
    for(const name of classes) {
      if(!this.classes.has(name)) {
        hasNewClasses = true;
        this.classes.add(name);
      }
    }

    // * the column's ancestors, which the snapshot has copies of: a copied rule may style them
    const ancestors: Element[] = [];
    for(let element = column.parentElement; element; element = element.parentElement) ancestors.push(element);
    const ancestorClasses = new Set(ancestors.flatMap((element) => Array.from(element.classList)));

    const selects = (rule: CSSStyleRule, all: boolean) => {
      const selector = rule.selectorText;
      const names = selector.match(/\.[A-Za-z0-9_-]+/g);
      if(names ? !names.some((name) => classes.has(name.slice(1)) || (all && ancestorClasses.has(name.slice(1)))) : !all) return false;
      const plain = selector
      .replace(/::?(before|after|placeholder|selection|marker|first-line|first-letter|-webkit-[a-z-]+)\b/g, '')
      .replace(/:(hover|focus|focus-visible|focus-within|active)\b/g, '')
      .split(',').map((part) => part.trim() || '*').join(', ');
      try {
        return column.matches(plain) || !!column.querySelector(plain) || (all && ancestors.some((element) => element.matches(plain)));
      } catch(err) {
        return false;
      }
    };

    // * a copied rule loses the condition it is under: one under a condition that does not hold now is not copied (the
    // * snapshot is shown only in the same layout, where it would not hold either)
    const holds = (rule: CSSRule) => {
      try {
        if(rule instanceof CSSMediaRule) return matchMedia(rule.media.mediaText).matches;
        if(rule instanceof CSSSupportsRule) return CSS.supports(rule.conditionText);
      } catch(err) {
        return false;
      }

      return true;
    };

    const selecting = (rules: CSSRuleList, out: CSSStyleRule[], all: boolean) => {
      for(const rule of Array.from(rules)) {
        if(rule instanceof CSSStyleRule) {
          if(selects(rule, all)) {
            out.push(rule);
            if(!all) return;
          }
        } else if((rule as CSSGroupingRule).cssRules && (!all || holds(rule))) {
          selecting((rule as CSSGroupingRule).cssRules, out, all);
        }
      }
    };

    const entry = getEntryStylesheet();
    const sheets: string[] = [], rules: CSSStyleRule[] = [];
    for(const sheet of Array.from(document.styleSheets)) {
      const owner = sheet.ownerNode as Element;
      if(owner === entry || owner?.parentElement !== document.head) continue;
      try {
        if(owner.localName === 'style') {
          const out: CSSStyleRule[] = [];
          selecting(sheet.cssRules, out, true);
          rules.push(...out);
        } else if(owner.localName === 'link' && sheet.href) {
          const url = new URL(sheet.href);
          if(url.origin !== location.origin) continue;
          let styles = this.sheetsChecked.get(sheet.href);
          if(!styles && (styles === undefined || hasNewClasses)) {
            const out: CSSStyleRule[] = [];
            selecting(sheet.cssRules, out, false);
            this.sheetsChecked.set(sheet.href, styles = !!out.length);
          }

          styles && sheets.push(url.pathname);
        }
      } catch(err) {}
    }

    return {sheets, rules};
  }

  private getFonts(column: HTMLElement) {
    const fonts = new Set<string>();
    const add = (style: CSSStyleDeclaration) => {
      const family = firstFamily(style.fontFamily);
      if(family && /^[1-9]00$/.test(style.fontWeight)) fonts.add(`${style.fontWeight} 16px ${family}`);
    };

    for(const selector of ['.user-title', '.dialog-subtitle', '.input-search-placeholder', '.menu-horizontal-div-item-span']) {
      const element = column.querySelector(selector);
      element && add(getComputedStyle(element));
    }

    const icon = column.querySelector('.tgico');
    icon && add(getComputedStyle(icon, '::before'));
    return [...fonts].slice(0, MAX_FONTS);
  }
}
