/*
 * Keeps the boot snapshot (see ./index.ts) of the tab's account up to date: a while after the chat list's column
 * changes, when the page has nothing else to do, its first screen is written to localStorage with what the reader
 * checks it against. Never with a passcode on, nor while the list shows anything the next start would not.
 */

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

// * an idle moment, at most IDLE_TIMEOUT away; where there are none (Safari), the next task
const requestIdle = (callback: () => void) => whenIdle(callback, {timeout: IDLE_TIMEOUT, fallback: 1});

const firstFamily = (family: string) => family.split(',')[0].trim();

/** The column shows what the next start does: the list of the first folder, at its top, nothing over it */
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

/**
 * Whether the chat list's `row` may still show in its preview a message deleted lately (`getDeletedPreviews`): till
 * another preview is in it - the subtitle it last finished painting is of none of them (appDialogsManager's
 * `lastMessageRenderKey`, which has the message's chat and id one after the other) - or it is gone. A chat whose row
 * shows another is let go of. A row the list on the screen does not know as its own, or one painting its subtitle
 * now, is taken to show one
 */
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
  /** a capture is under way (it takes two idle moments), and whether the column changed meanwhile */
  private capturing: boolean;
  private changedWhileCapturing: boolean;
  /** when the last capture began, whatever came of it: the next begins `MIN_INTERVAL` after it */
  private lastCaptureStart = 0;
  /** the last record written, as kept, and the deletion it was written after: one the same is not written again */
  private lastRecord: string;
  private lastEpoch: string;
  /** the pictures of the last snapshot as data URLs, by what they show at what size: those of the next are not drawn again */
  private pictures = new Map<string, string>();
  private picturesUsed: Map<string, string>;
  /** whether a chunk's stylesheet styles the column, as found while it had no classes but `classes` */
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
    // * the account's snapshot is deleted for them (apiManagerProxy), and written anew even with the column as it was
    PREVIEW_REMOVAL_EVENTS.forEach((event) => rootScope.addEventListener(event, this.schedule));
    rootScope.addEventListener('dialog_draft', this.schedule);
    this.schedule();
  }

  private schedule = debounce(() => {
    clearTimeout(this.timeout);
    // * one capture at a time: a change meanwhile is taken up once it ends, the interval since its start asked again
    if(this.capturing) {
      this.changedWhileCapturing = true;
      return;
    }

    const wait = Math.max(0, this.lastCaptureStart + MIN_INTERVAL - Date.now());
    if(wait) {
      this.timeout = window.setTimeout(this.schedule, wait);
      return;
    }

    // * the session of now: a switch of account in between ends it, and this write with it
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

  /**
   * The column's box, the page's layout and what the column shows, when a snapshot may be taken of it now - else
   * nothing: the same view in the same layout has the same `view`, and one that changes while a snapshot is made makes
   * it of another one
   */
  private getCapture(column: HTMLElement) {
    if(document.visibilityState !== 'visible' || apiManagerProxy.isLoggingOut() || !rootScope.myId) return;
    // * the question about a new sign-in over the list is the server's word of now, which the start asks for again (and
    // * it may be answered meanwhile): nothing is written while it is asked
    if(!column?.isConnected || document.body.classList.contains(UNCONFIRMED_AUTHORIZATION_CLASS) || !isColumnAsAtStart(column)) return;
    const rect = column.getBoundingClientRect();
    if(!rect.width || !rect.height || rect.left < 0 || rect.right > innerWidth + .5) return;
    const root = document.documentElement;
    const layout = {
      // * with the column's width as the user set it, and the box it gives: a start with another is not painted it
      ...readSnapshotLayout(),
      // * the folders' strip shown: the start waits for it (the server's folders) only then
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
      // * the first folder's (folders may have been reordered)
      column.querySelector(FIRST_FOLDER_TAB)?.textContent
    ]);
    return {rect, layout, view};
  }

  private async write() {
    const session = getAccountSession();
    // * a deletion of the snapshots from now on, in any tab (the passcode going on, a sign-out), is not undone by this
    // * one: it is written against this (`storeBootSnapshot`)
    const epoch = getBootSnapshotEpoch();
    const column = document.getElementById('column-left');
    if(!this.getCapture(column)) return;
    const accountNumber = getCurrentAccount();
    const userId = String(rootScope.myId);
    // * never kept in the clear with a passcode: the slot's record is there only without one
    if(await DeferredIsUsingPasscode.isUsingPasscode() || !isBootSnapshotWritable(accountNumber, userId, epoch)) return;

    const capture = this.getCapture(column);
    if(!capture) return;
    const {rect, layout} = capture;
    const {sheets, rules} = this.getStyles(column);
    // * the rest in an idle moment of its own: the two together are a long task on a slow machine
    await new Promise<void>((resolve) => requestIdle(resolve));
    // * anything changed meanwhile (another folder, the search, the window's size, the notice of a sign-in, the account)
    // * makes what was found of the styles another view's
    if(session.ended || !isBootSnapshotEpoch(epoch) ||
      this.getCapture(column)?.view !== capture.view) return;

    // * the theme the page starts with next is this one, or the snapshot would be refused for it
    const root = document.documentElement;
    const scheme = root.classList.contains('night') ? 'dark' : 'light';
    const theme = readBootTheme();
    if(theme?.scheme !== scheme) return;

    // * the rules go first, as they come before the column in the page
    // * the root's own rules (the theme's variables) are the snapshot's root's: a shadow tree has no `:root`
    // * through the allowlist here, as the column's own style elements are as they are taken (serializeColumn)
    const style = sanitizeStyleElement(rules
    .map((rule) => rule.selectorText.includes(':root') ? rule.cssText.replace(rule.selectorText, rule.selectorText.replace(/:root\b/g, 'html')) : rule.cssText)
    .join('\n'));
    let maxRows = Infinity, html: string;
    this.picturesUsed = new Map();
    for(let attempt = 0; attempt < 4; ++attempt) {
      const result = serializeColumn(column, {bottom: rect.bottom, maxRows, picture: this.picture, skipRow: isDeletedPreviewShown});
      html = style + result.html;
      if(html.length <= MAX_SIZE || !result.rows) break;
      // * too large: the rows at the bottom go
      maxRows = Math.max(0, Math.floor(result.rows * MAX_SIZE / html.length) - 1);
    }

    // * only the pictures of this one are kept for the next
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

    // * the same as the last one, theme and all, and not deleted since: nothing to write
    const value = JSON.stringify(record);
    if(value === this.lastRecord && epoch === this.lastEpoch) return;

    if(apiManagerProxy.isLoggingOut() || !(await storeBootSnapshot(accountNumber, userId, value, epoch))) return;
    this.lastRecord = value;
    this.lastEpoch = epoch;
  }

  /**
   * What styles the column besides the entry stylesheet, which the page has later than the snapshot is painted: the
   * stylesheets of the app's chunks (their paths) and the rules the app's own style elements in the head have for it
   * (copied) - those with a rule that selects anything in the column, read by the classes first
   */
  private getStyles(column: HTMLElement) {
    const classes = new Set<string>();
    for(const element of [column, ...column.querySelectorAll('*')]) {
      element.classList.forEach((name) => classes.add(name));
    }

    // * a stylesheet found to style the column is kept, one found not to is looked at again only for classes new to it
    let hasNewClasses = false;
    for(const name of classes) {
      if(!this.classes.has(name)) {
        hasNewClasses = true;
        this.classes.add(name);
      }
    }

    // * the column's ancestors, which the snapshot has copies of: a copied rule may style them (a page with no entry
    // * stylesheet - the dev server's - has all of its rules in style elements)
    const ancestors: Element[] = [];
    for(let element = column.parentElement; element; element = element.parentElement) ancestors.push(element);
    const ancestorClasses = new Set(ancestors.flatMap((element) => Array.from(element.classList)));

    const selects = (rule: CSSStyleRule, all: boolean) => {
      const selector = rule.selectorText;
      const names = selector.match(/\.[A-Za-z0-9_-]+/g);
      if(names ? !names.some((name) => classes.has(name.slice(1)) || (all && ancestorClasses.has(name.slice(1)))) : !all) return false;
      // * what a selector only matches on hover or with a pseudo-element is matched without them
      const plain = selector
      .replace(/::?(before|after|placeholder|selection|marker|first-line|first-letter|-webkit-[a-z-]+)\b/g, '')
      .replace(/:(hover|focus|focus-visible|focus-within|active)\b/g, '')
      // * a bare pseudo-element (`::before`) is of every element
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

  /** `weight size family` of the column's text and its icons, for the reader to have them loaded first */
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
