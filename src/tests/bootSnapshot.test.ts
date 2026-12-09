import '@helpers/peerIdPolyfill';
import {createRequire} from 'node:module';
import type {BootSnapshotApi, BootSnapshotEnv, BootSnapshotRecord} from '@lib/bootSnapshot';
import {checkBootSnapshot, getBootSnapshotEpoch, getBootSnapshotKey, isBootSnapshotEpoch, deleteBootSnapshots, isPasscodeMarked, purgeBootSnapshotsOfOthers, settleBootSnapshotOnStart, whileNoPasscodeChange, BOOT_SNAPSHOT_LOCK, PASSCODE_CHANGE_LOCK, SNAPSHOT_SKIP_CLASS} from '@lib/bootSnapshot/common';
import {seedBootSnapshots, storedBootSnapshots} from '@/tests/helpers/bootSnapshots';
import {sanitizeSnapshotToString, getShownFolderTab} from '@lib/bootSnapshot/sanitize';
import {createWebLocks, installWebLocks, removeWebLocks, stubWebLocks} from '@/tests/helpers/webLocks';
import deferred from '@/tests/helpers/deferred';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import pause from '@helpers/schedulers/pause';
import {serializeColumn} from '@lib/bootSnapshot/serialize';
import compileInlineScriptForTest from '@/tests/helpers/inlineScript';
import {stubSystemDark} from '@/tests/helpers/systemColorScheme';
import {BOOT_THEME_KEY} from '@helpers/bootTheme';
import {SIDEBAR_LEFT_WIDTH_KEY} from '@helpers/sidebarLeftWidthKey';
import {EXPECTED_ACCOUNT_KEY} from '@lib/accounts/redirectedStart';
import {KEPT_FLAGS_KEY} from '@config/flags';

// * the writer asks it whether a sign-out has come; the real one sets up the page's side of the workers as it loads
vi.mock('@lib/apiManagerProxy', () => ({default: {isLoggingOut: () => false}}));

// * the reader as index.html has it, built from its source as the page gets it: it runs before any module, so it is
// * tested as the page runs it, a page of its own for every load (jsdom has no types here)
const {JSDOM} = createRequire(import.meta.url)('jsdom');
const READER_FILE = 'src/lib/bootSnapshot/reader.inline.ts';
const READER = compileInlineScriptForTest(READER_FILE);
// * as the dev server inlines it: its start tells its pages by
const DEV_READER = compileInlineScriptForTest(READER_FILE, 'dev-1');
const VERSION = './index-AAAA.js|./index-BBBB.css';
const HEAD = '<script type="module" src="./index-AAAA.js"></script><link rel="stylesheet" href="./index-BBBB.css">';
const BOOT_THEME = JSON.stringify({scheme: 'dark', system: false, dark: {background: '#181818'}});

type Page = {window: Window & typeof globalThis, api: BootSnapshotApi, host: () => HTMLElement};

type PageOptions = {
  url?: string,
  storage?: Record<string, string>,
  session?: Record<string, string>,
  referrer?: string,
  width?: number,
  height?: number,
  dark?: boolean,
  head?: string,
  reader?: string,
  /** the origin's Web Locks as the page finds them (its own, free, by default; `null`: none) */
  locks?: LockManager | null,
  /** the snapshot is off by default: on as Settings → Experimental keeps it for the site (here, by default), or not */
  kept?: boolean
};

/** A page as it loads: what localStorage holds before, the reader run where index.html has it */
function openPage({
  url = 'http://localhost/',
  storage = {},
  session = {},
  referrer,
  width = 1440,
  height = 900,
  dark = false,
  head = HEAD,
  reader = READER,
  locks = createWebLocks(),
  kept = true
}: PageOptions = {}): Page {
  const dom = new JSDOM(`<!DOCTYPE html><html><head>${head}</head><body><div class="whole page-chats" style="display: none;" id="page-chats">` +
    '<div id="main-columns" class="tabs-container" data-animation="navigation"></div></div></body></html>', {
    url,
    referrer,
    runScripts: 'dangerously',
    pretendToBeVisual: true
  });
  const window = dom.window as unknown as Window & typeof globalThis;
  kept && window.localStorage.setItem(KEPT_FLAGS_KEY, JSON.stringify(['snapshot']));
  for(const key in storage) window.localStorage.setItem(key, storage[key]);
  for(const key in session) window.sessionStorage.setItem(key, session[key]);
  Object.defineProperty(window, 'innerWidth', {value: width, writable: true, configurable: true});
  Object.defineProperty(window, 'innerHeight', {value: height, writable: true, configurable: true});
  locks && installWebLocks(locks, window.navigator);
  stubSystemDark(window, dark);
  const script = window.document.createElement('script');
  script.id = 'boot-snapshot';
  script.textContent = reader;
  window.document.body.append(script);
  return {window, api: window.tgBootSnapshot, host: () => window.document.querySelector('.boot-snapshot')};
}

/** The real column of `markup` in the page, its page of chats shown */
function mountLiveColumn(page: Page, markup: string) {
  const document = page.window.document;
  const column = document.createElement('div');
  column.id = 'column-left';
  column.innerHTML = markup;
  document.getElementById('main-columns').append(column);
  document.getElementById('page-chats').style.display = '';
  return column;
}

// * a strip hidden as it is without folders of one's own (the stylesheet's `.hide`, which jsdom does not apply) - and
// * `visibility: hidden` set on an element or above it, when asked about it; what it returns puts the window's back
function hiddenUnderHide(window: Window & typeof globalThis) {
  const prototype = window.Element.prototype;
  const checkVisibility = prototype.checkVisibility;
  prototype.checkVisibility = function(this: Element, options?: CheckVisibilityOptions) {
    if(this.closest('.hide')) return false;
    for(let element = this as HTMLElement; options?.visibilityProperty && element; element = element.parentElement) {
      if(element.style?.visibility === 'hidden') return false;
    }

    return true;
  };

  return () => {
    prototype.checkVisibility = checkVisibility;
  };
}

const ACCOUNT = JSON.stringify({userId: '42', dcId: 2});
const record = (changes: Partial<BootSnapshotRecord> = {}): BootSnapshotRecord => ({
  format: 2,
  version: VERSION,
  userId: '42',
  width: 1440,
  height: 900,
  dpr: 1,
  mobile: false,
  sidebar: '',
  forcedRtl: false,
  scheme: 'dark',
  background: '#181818',
  rect: {x: 16, y: 16, width: 360, bottom: 16},
  dir: 'ltr',
  lang: 'en',
  htmlClass: 'no-touch night',
  htmlStyle: '--surface-color: #212121; --primary-color: #8774e1',
  bodyClass: 'animation-level-2 is-left-column-shown',
  sheets: ['/appDialogsManager-CCCC.css'],
  fonts: ['400 16px Roboto'],
  tabs: false,
  html: '<div id="column-left" class="sidebar-left"><a class="chatlist-chat" data-snapshot-peer="777"><span class="user-title">Telegram</span></a></div>',
  ...changes
});
const KEY = getBootSnapshotKey(1);
const stored = (changes?: Partial<BootSnapshotRecord>, extra: Record<string, string> = {account1: ACCOUNT}) => ({
  [KEY]: JSON.stringify(record(changes)),
  [BOOT_THEME_KEY]: BOOT_THEME,
  ...extra
});

describe('boot snapshot: the allowlist', () => {
  const sanitize = sanitizeSnapshotToString;

  test('keeps the elements and attributes it names, drops handlers, scripts and the rest', () => {
    const out = sanitize('<div class="row" onclick="steal()" id="mine" data-x="1" tabindex="0" contenteditable="true" title="t" role="link">' +
      '<script>steal()</script><iframe src="https://evil"></iframe><object data="x"></object><form action="x"><input name="x"></form>' +
      '<span dir="auto" aria-hidden="true">Hi</span><b>bold</b></div>');
    expect(out).toBe('<div class="row"><span dir="auto" aria-hidden="true">Hi</span><b>bold</b></div>');
  });

  test('keeps only the ids the stylesheets select', () => {
    expect(sanitize('<div id="column-left"><div id="folders-container"></div><div id="tab-1"></div></div>'))
    .toBe('<div id="column-left"><div id="folders-container"></div><div></div></div>');
  });

  test('pictures: data URLs of raster images only', () => {
    expect(sanitize('<img class="avatar-photo" src="data:image/webp;base64,AAAA" alt="" width="54">'))
    .toBe('<img class="avatar-photo" src="data:image/webp;base64,AAAA" alt="" width="54">');
    for(const src of ['blob:http://localhost/1', 'https://evil/x.png', 'javascript:alert(1)', 'data:text/html;base64,AAAA',
      'data:image/svg+xml;base64,AAAA', 'assets/img/emoji/1f603.png', '//evil/x.png']) {
      expect(sanitize(`<img src="${src}">`)).toBe('');
    }
  });

  test('links lose their address, custom elements become spans and run nothing', () => {
    expect(sanitize('<a class="chatlist-chat" href="javascript:alert(1)" data-snapshot-peer="-1001">x</a>'))
    .toBe('<a class="chatlist-chat" data-snapshot-peer="-1001">x</a>');
    expect(sanitize('<a data-snapshot-peer="1; alert(1)">x</a>')).toBe('<a>x</a>');
    expect(sanitize('<a data-snapshot-peer="archive">x</a>')).toBe('<a>x</a>');
    expect(sanitize('<custom-emoji-element class="custom-emoji" data-doc-id="1">x</custom-emoji-element>'))
    .toBe('<span class="custom-emoji">x</span>');
    expect(sanitize('<div class="avatar" data-color="red" data-stories-count="3" data-peer-id="1"></div>'))
    .toBe('<div class="avatar" data-color="red" data-stories-count="3"></div>');
    expect(sanitize('<div data-color="red; x"></div>')).toBe('<div></div>');
  });

  test('a field keeps its look, not what is typed in it', () => {
    expect(sanitize('<input type="text" class="input-search-input" value="secret" placeholder=" " autofocus>'))
    .toBe('<input type="text" class="input-search-input">');
    expect(sanitize('<input type="password" value="x">')).toBe('<input>');
  });

  test('inline styles: no address but a picture\'s data URL', () => {
    expect(sanitize('<div style="color: red; background: url(https://evil/x.png); top: 4px"></div>'))
    .toBe('<div style="color: red; top: 4px"></div>');
    expect(sanitize('<div style="background-image: url(&quot;data:image/png;base64,AAAA&quot;); width: expression(alert(1)); behavior: url(x.htc)"></div>'))
    .toBe('<div style="background-image: url(&quot;data:image/png;base64,AAAA&quot;)"></div>');
    expect(sanitize('<div style="--progress: 1; transform: translateY(-69px)"></div>'))
    .toBe('<div style="--progress: 1; transform: translateY(-69px)"></div>');
    expect(sanitize('<div style="background: image-set(\'https://evil\' 1x)"></div>')).toBe('<div></div>');
  });

  test('style elements: plain rules, kept to the snapshot, nothing that loads', () => {
    expect(sanitize('<style>#folders-container .folders-scrollable {--chatlist-overlay-height: 129px}</style>'))
    .toBe('<style>.boot-snapshot #folders-container .folders-scrollable {--chatlist-overlay-height: 129px}</style>');
    expect(sanitize('<style>.a::before, .b {content: ""; mask-image: url("data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E")}</style>'))
    .toBe('<style>.boot-snapshot .a::before, .boot-snapshot .b {content: ""; mask-image: url("data:image/svg+xml,%3Csvg%3E%3C%2Fsvg%3E")}</style>');
    // * sanitized again on the way in: the same
    const once = sanitize('<style>.a {color: red}</style>');
    expect(sanitize(once)).toBe(once);
    for(const css of ['@import url(https://evil/x.css);', '.a {background: url(https://evil/x.png)}', '@font-face {src: url(x)}',
      '.a {color: red} @media print {.a {color: blue}}', 'body:has(.x) {color: red}', '.a {color: red}</style><script>x()</script>']) {
      expect(sanitize(`<style>${css}</style>`)).not.toMatch(/evil|url\(x|@|<script|has/);
    }
  });

  test('svg: drawings and the page\'s own symbols, nothing that runs or loads', () => {
    expect(sanitize('<svg viewBox="0 0 24 24" class="verified-icon" onload="x()"><use href="#verified-icon-check"></use>' +
      '<use href="https://evil/x.svg#a"></use><path d="M0 0" fill="url(#paint0)" onclick="x()"></path>' +
      '<path fill="url(https://evil)"></path><foreignObject><div>x</div></foreignObject><script>x()</script></svg>'))
    .toBe('<svg viewBox="0 0 24 24" class="verified-icon"><use href="#verified-icon-check"></use><use></use>' +
      '<path d="M0 0" fill="url(#paint0)"></path><path></path></svg>');
    // * no html inside a drawing, no drawing's parts outside one
    expect(sanitize('<path d="M0"></path>')).toBe('');
  });
});

describe('boot snapshot: when the reader shows it', () => {
  const env = (changes: Partial<BootSnapshotEnv> = {}): BootSnapshotEnv => ({
    version: VERSION, userId: '42', width: 1440, height: 900, dpr: 1, sidebar: '', forcedRtl: false, scheme: 'dark', background: '#181818', hash: false,
    ...changes
  });
  const api = {check: checkBootSnapshot};

  test('the same build, account, layout, direction and theme', () => {
    expect(api.check(record(), env())).toBe('');
    expect(api.check(record({format: 0}), env())).toBe('format');
    expect(api.check(record({html: 'x'.repeat(400001)}), env())).toBe('format');
    expect(api.check(record(), env({version: './index-other.js|./index-BBBB.css'}))).toBe('version');
    expect(api.check(record(), env({version: ''}))).toBe('unknown');
    expect(api.check(record(), env({userId: '43'}))).toBe('account');
    expect(api.check(record(), env({userId: ''}))).toBe('account');
    expect(api.check(record(), env({width: 1280}))).toBe('layout');
    expect(api.check(record(), env({dpr: 2}))).toBe('layout');
    // * a taller window than it was taken in shows more of the list than it has; a lower one, less of the same
    expect(api.check(record(), env({height: 1000}))).toBe('layout');
    expect(api.check(record(), env({height: 800}))).toBe('');
    expect(api.check(record({height: undefined}), env())).toBe('layout');
    // * the column resized, or collapsed, since
    expect(api.check(record(), env({sidebar: '420'}))).toBe('layout');
    expect(api.check(record({sidebar: '420'}), env({sidebar: '0'}))).toBe('layout');
    expect(api.check(record({sidebar: '420'}), env({sidebar: '420'}))).toBe('');
    expect(api.check(record(), env({forcedRtl: true}))).toBe('direction');
    // * the theme the page starts with is another: its scheme, or another theme of the same scheme
    expect(api.check(record(), env({scheme: 'light'}))).toBe('theme');
    expect(api.check(record(), env({background: '#0e1621'}))).toBe('theme');
    expect(api.check(record(), env({scheme: undefined, background: undefined}))).toBe('theme');
    expect(api.check(record({mobile: true}), env({hash: true}))).toBe('chat');
    expect(api.check(record({mobile: false}), env({hash: true}))).toBe('');
  });

  test('painted over the column, hidden from assistive technology and the keyboard, with its styles', () => {
    const page = openPage({storage: stored()});
    const host = page.host();
    expect(host).toBeTruthy();
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(host.style.left).toBe('16px');
    expect(host.style.width).toBe('360px');
    const root = host.shadowRoot.querySelector('html');
    expect(root.inert).toBe(true);
    expect(root.className).toBe('no-touch night');
    expect(root.style.getPropertyValue('--surface-color')).toBe('#212121');
    expect(host.shadowRoot.querySelector('body').className).toBe('animation-level-2 is-left-column-shown');
    expect(host.shadowRoot.querySelector('.chatlist-chat .user-title').textContent).toBe('Telegram');
    // * in a shadow tree: none of the ids it keeps is the document's a second time
    const document = page.window.document;
    expect(document.querySelectorAll('[id="page-chats"]').length).toBe(1);
    expect(document.getElementById('column-left')).toBeNull();
    expect(host.shadowRoot.getElementById('column-left')).toBeTruthy();
    expect(host.shadowRoot.querySelector('link[href="http://localhost/appDialogsManager-CCCC.css"]')).toBeTruthy();
    page.api.remove('test');
    expect(page.host()).toBeNull();
  });

  test('the slot of the address', () => {
    const page = openPage({url: 'http://localhost/?account=2', storage: {
      [getBootSnapshotKey(2)]: JSON.stringify(record({userId: '7'})),
      account2: JSON.stringify({userId: '7'}),
      ...stored()
    }});
    expect(page.host().shadowRoot.querySelector('.user-title')).toBeTruthy();
  });

  test('a build for the test servers, as one opened with ?test=1: the production servers\' snapshots are left be', () => {
    const reader = compileInlineScriptForTest(READER_FILE, '', true);
    for(const storage of [stored(), stored({version: 'old'}), stored({}, {})]) {
      const page = openPage({storage, reader});
      expect(page.host()).toBeNull();
      expect(page.window.localStorage.getItem(KEY)).toBe(storage[KEY]);
    }
  });

  test('another build, account or sign-in: not shown, and gone', () => {
    const cases: Record<string, string>[] = [
      stored({version: 'old'}),
      stored({format: 0}),
      // * signed out, or a passcode on: the slot's record is not in the clear
      stored({}, {}),
      stored({}, {account1: JSON.stringify({userId: '43'})}),
      // * Web A put a test servers' account of the same id in the slot meanwhile: not this client's (`isForeign`)
      stored({}, {account1: JSON.stringify({userId: '42', dcId: 2, isTest: true})})
    ];
    for(const storage of cases) {
      const page = openPage({storage});
      expect(page.host()).toBeNull();
      expect(page.window.localStorage.getItem(KEY)).toBeNull();
    }
  });

  test('another layout, direction or theme, or a page it is not for: not shown, and kept', () => {
    const cases: Parameters<typeof openPage>[0][] = [
      {storage: stored(), width: 390},
      {storage: {...stored(), [SIDEBAR_LEFT_WIDTH_KEY]: '0'}},
      {storage: stored(), url: 'http://localhost/?rtl=1'},
      // * a theme that follows the system's, which is light now; another theme of the scheme chosen since
      {storage: {...stored(), [BOOT_THEME_KEY]: JSON.stringify({system: true, light: {background: '#ffffff'}, dark: {background: '#181818'}})}},
      {storage: {...stored(), [BOOT_THEME_KEY]: JSON.stringify({scheme: 'dark', dark: {background: '#0e1621'}})}},
      // * a start that goes on as another slot's: opened from t.me (the slot last used there), or come back as its
      // * account, which another slot has now
      {storage: stored(), url: 'https://web.telegram.org/k/', referrer: 'https://t.me/durov'},
      {storage: stored(), session: {[EXPECTED_ACCOUNT_KEY]: '1:43'}},
      {storage: stored({mobile: true}), url: 'http://localhost/#@durov'},
      // * off: by default, the URL's `?snapshot=1` and the kept flag both absent
      {storage: stored(), kept: false},
      {storage: stored(), kept: false, url: 'http://localhost/?snapshot=0'},
      {storage: stored(), url: 'http://localhost/?test=1'},
      {storage: stored(), url: 'http://localhost/?popups=1'},
      {storage: stored(), url: 'http://localhost/?widgets=1'},
      // * a page with neither a build's entry files nor a dev server's start to tell its snapshot by
      {storage: stored(), head: ''}
    ];
    for(const options of cases) {
      const page = openPage(options);
      expect(page.host()).toBeNull();
      expect(page.window.localStorage.getItem(KEY)).not.toBeNull();
    }
  });

  test('off by default: on by the URL\'s ?snapshot=1, or by the flag Settings → Experimental keeps for the site', () => {
    expect(openPage({storage: stored(), kept: false}).host()).toBeNull();
    expect(openPage({storage: stored(), kept: false, url: 'http://localhost/?snapshot=1'}).host()).toBeTruthy();
    expect(openPage({storage: stored()}).host()).toBeTruthy();
    // * another kept flag is not it
    expect(openPage({storage: {...stored(), [KEPT_FLAGS_KEY]: JSON.stringify(['debug'])}, kept: false}).host()).toBeNull();
  });

  test('a theme that follows the system\'s, as the system has it now', () => {
    const storage = {...stored(), [BOOT_THEME_KEY]: JSON.stringify({system: true, light: {background: '#ffffff'}, dark: {background: '#181818'}})};
    expect(openPage({storage, dark: true}).host()).toBeTruthy();
  });

  test('the start this tab was to make as its account, which is still in its slot', () => {
    expect(openPage({storage: stored(), session: {[EXPECTED_ACCOUNT_KEY]: '1:42'}}).host()).toBeTruthy();
    // * t.me sends only to the main domains
    expect(openPage({storage: stored(), referrer: 'https://t.me/durov'}).host()).toBeTruthy();
  });

  test('the dev server: told by its start', () => {
    const storage = stored({version: 'dev-1'});
    expect(openPage({storage, head: '', reader: DEV_READER}).host()).toBeTruthy();
    // * another start of it: gone
    const page = openPage({storage: stored({version: 'dev-0'}), head: '', reader: DEV_READER});
    expect(page.host()).toBeNull();
    expect(page.window.localStorage.getItem(KEY)).toBeNull();
  });

  test('says why it went, once, to whoever asked', () => {
    const page = openPage({storage: stored()});
    const gone = vi.fn();
    page.api.onRemove(gone);
    page.api.remove('timeout');
    page.api.remove('handoff');
    expect(gone.mock.calls).toEqual([['timeout']]);
    // * none shown: nothing to say
    const empty = openPage();
    const never = vi.fn();
    empty.api.onRemove(never);
    expect(never).not.toHaveBeenCalled();
  });

  const frames = (page: Page, count: number) => new Promise<void>((resolve) => {
    const next = () => count-- ? page.window.requestAnimationFrame(next) : resolve();
    next();
  });

  test('goes in the frame the real list is up, not before', async() => {
    const page = openPage({storage: stored()});
    const gone = vi.fn();
    page.api.onRemove(gone);
    page.api.committed(0);
    await frames(page, 3);
    // * the page of chats is still hidden
    expect(page.host()).toBeTruthy();
    page.window.document.getElementById('page-chats').style.display = '';
    await frames(page, 2);
    expect(page.host()).toBeNull();
    expect(gone).toHaveBeenCalledWith('handoff');
  });

  test('goes when the app shows the sign-in instead', async() => {
    const page = openPage({storage: stored()});
    const root = page.window.document.createElement('div');
    root.id = 'auth-flow-root';
    page.window.document.body.append(root);
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('a photo it shows is not put out for initials while the real row\'s photo loads', async() => {
    const page = openPage({storage: stored({
      html: '<div id="column-left"><a class="chatlist-chat" data-snapshot-peer="777"><img class="avatar-photo" src="data:image/png;base64,AAAA">' +
        '<span class="user-title">Telegram</span></a></div>'
    })});
    const document = page.window.document;
    page.window.Element.prototype.checkVisibility = () => true;
    const column = mountLiveColumn(page, '<a class="chatlist-chat" data-peer-id="777"><span class="avatar">T</span><span class="user-title">Telegram</span></a>');
    page.api.committed(1);
    await frames(page, 3);
    expect(page.host()).toBeTruthy();

    const photo = document.createElement('img');
    photo.className = 'avatar-photo';
    column.querySelector('.avatar').append(photo);
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  const liveColumn = (page: Page, stripHidden: boolean) => mountLiveColumn(page,
    `<div class="folders-tabs-scrollable${stripHidden ? ' hide' : ''}"><div class="menu-horizontal-div"><div>All</div></div></div>` +
    '<a class="chatlist-chat" data-peer-id="777"><span class="user-title">Telegram</span></a>');

  test('the folders\' strip it shows is waited for until it is shown, not just there', async() => {
    const page = openPage({storage: stored({tabs: true})});
    hiddenUnderHide(page.window);
    const column = liveColumn(page, true);
    page.api.committed(1);
    await frames(page, 3);
    // * All Chats' tab is there, its strip hidden till the server's folders are in
    expect(page.host()).toBeTruthy();
    column.querySelector('.hide').classList.remove('hide');
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('one without the strip (no folders of one\'s own) goes with the rows, the hidden strip not waited for', async() => {
    const page = openPage({storage: stored({tabs: false})});
    hiddenUnderHide(page.window);
    liveColumn(page, true);
    page.api.committed(1);
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('a strip it shows that the page does not (the folders at the side, or none of one\'s own any more): not waited for once the folders are in', async() => {
    const page = openPage({storage: stored({tabs: true})});
    hiddenUnderHide(page.window);
    liveColumn(page, true);
    page.api.committed(1);
    await frames(page, 3);
    // * the folders still coming: it may yet be shown
    expect(page.host()).toBeTruthy();
    page.api.foldersSettled();
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('the start opens another folder than the one whose page came: its page is waited for, not the other\'s', async() => {
    const page = openPage({storage: stored()});
    hiddenUnderHide(page.window);
    // * All Chats' page came, empty, while its folder was held unseen; the server's first folder opens over it
    const column = mountLiveColumn(page, '<div class="shown"></div>');
    page.api.committed(0);
    page.api.committed(undefined);
    await frames(page, 3);
    expect(page.host()).toBeTruthy();
    column.querySelector('.shown').innerHTML = '<a class="chatlist-chat" data-peer-id="2"><span class="user-title">Work</span></a>';
    page.api.committed(1);
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('the rows waited for are those of the list on the screen: another folder\'s, put away, are not', async() => {
    const page = openPage({storage: stored()});
    hiddenUnderHide(page.window);
    const column = mountLiveColumn(page, '<div class="hide"><a class="chatlist-chat" data-peer-id="1"><span class="user-title">All</span></a></div>' +
      '<div class="shown"><archive-dialog class="chatlist-chat"><span>Archived chats</span></archive-dialog></div>');
    page.api.committed(1);
    await frames(page, 3);
    expect(page.host()).toBeTruthy();
    // * under the archive's row, which has no name of its own
    column.querySelector('.shown').insertAdjacentHTML('beforeend', '<a class="chatlist-chat" data-peer-id="2"><span class="user-title">Work</span></a>');
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('a list held unseen (its folders not in yet) is not handed over to, even with no rows', async() => {
    const page = openPage({storage: stored()});
    const column = mountLiveColumn(page, '<div id="folders-container" class="is-list-held"></div>');
    page.api.committed(0);
    await frames(page, 3);
    expect(page.host()).toBeTruthy();
    column.firstElementChild.classList.remove('is-list-held');
    await frames(page, 2);
    expect(page.host()).toBeNull();
  });

  test('a window resized before it is revealed or while it is up: taken away, not left laid out for another', async() => {
    const before = openPage({storage: stored()});
    expect(before.host().style.opacity).toBe('0');
    before.window.innerWidth = 1000;
    await vi.waitFor(() => expect(before.host()).toBeNull(), {timeout: 3000});

    const after = openPage({storage: stored()});
    await vi.waitFor(() => expect(after.host().style.opacity).toBe(''), {timeout: 3000});
    after.window.dispatchEvent(new after.window.Event('resize'));
    expect(after.host()).toBeTruthy();
    after.window.innerWidth = 1000;
    after.window.dispatchEvent(new after.window.Event('resize'));
    expect(after.host()).toBeNull();
  });

  test('a window taller than it was taken in, at the start or while it is up: not shown, taken away - it has no rows for the rest', async() => {
    expect(openPage({storage: stored(), height: 1000}).host()).toBeNull();
    expect(openPage({storage: stored(), height: 800}).host()).toBeTruthy();

    const page = openPage({storage: stored()});
    await revealed(page);
    page.window.innerHeight = 850;
    page.window.dispatchEvent(new page.window.Event('resize'));
    expect(page.host()).toBeTruthy();
    page.window.innerHeight = 1000;
    page.window.dispatchEvent(new page.window.Event('resize'));
    expect(page.host()).toBeNull();
  });

  test('the list\'s skeleton gives way to it only once it is revealed; its going is told of while it waits unseen too', async() => {
    const page = openPage({storage: stored()});
    expect(page.host().style.opacity).toBe('0');
    // * transparent: the column would be blank without the skeleton
    expect(page.api.isShown()).toBe(false);
    await revealed(page);
    expect(page.api.isShown()).toBe(true);

    const waiting = openPage({storage: stored()});
    const gone = vi.fn();
    waiting.api.onRemove(gone);
    waiting.api.remove('timeout');
    expect(gone).toHaveBeenCalledWith('timeout');
    expect(waiting.api.isShown()).toBe(false);
  });

  test('until it is revealed the whole of it is transparent, which no style inside can undo (as `visible` undoes `visibility: hidden`), and lets presses through', async() => {
    const page = openPage({storage: stored()});
    const host = page.host();
    expect(host.style.opacity).toBe('0');
    expect(host.style.visibility).toBe('');
    expect(host.style.pointerEvents).toBe('none');
    await revealed(page);
    expect(host.style.pointerEvents).toBe('');
  });

  test('deleted by this tab itself (no storage event of its own): taken away', async() => {
    const page = openPage({storage: stored()});
    await vi.waitFor(() => expect(page.host().style.opacity).toBe(''), {timeout: 3000});
    page.api.recheck();
    expect(page.host()).toBeTruthy();
    page.window.localStorage.removeItem(KEY);
    page.api.recheck();
    expect(page.host()).toBeNull();
  });

  test('the row of the chat open when it was taken stays marked only if the address opens that chat', () => {
    const html = '<div id="column-left"><a class="chatlist-chat active" data-snapshot-peer="777"><span class="user-title">Telegram</span></a></div>';
    const marked = (hash: string) => {
      const page = openPage({url: 'http://localhost/' + hash, storage: stored({html})});
      return !!page.host().shadowRoot.querySelector('.chatlist-chat.active');
    };

    expect(marked('')).toBe(false);
    expect(marked('#777')).toBe(true);
    expect(marked('#/im?p=777')).toBe(true);
    expect(marked('#777?message=5')).toBe(true);
    // * another chat, one it cannot tell (a username), or another thing of the same (a post, a thread, its stories)
    expect(marked('#778')).toBe(false);
    expect(marked('#@telegram')).toBe(false);
    expect(marked('#777?thread=5')).toBe(false);
    expect(marked('#777?post=5')).toBe(false);
    expect(marked('#777?story')).toBe(false);
  });

  test('markup that got in somehow is sanitized on the way in too', () => {
    const page = openPage({storage: stored({html: '<div id="column-left" onclick="x()"><img src="https://evil/x.png"><script>x()</script><span>ok</span></div>'})});
    expect(page.host().shadowRoot.querySelector('#column-left').outerHTML).toBe('<div id="column-left"><span>ok</span></div>');
  });

  test('the classes, the language and the variables it is given are checked too', () => {
    const page = openPage({storage: stored({
      htmlClass: 'night "><img src=x>',
      bodyClass: 'a b<c',
      lang: 'en"><x',
      htmlStyle: '--a: 1; --b: url(https://evil/x.png); color: red'
    })});
    const root = page.host().shadowRoot.querySelector('html');
    expect(root.className).toBe('night');
    expect(root.hasAttribute('lang')).toBe(false);
    expect(root.style.getPropertyValue('--a')).toBe('1');
    expect(root.style.getPropertyValue('--b')).toBe('');
    expect(root.style.color).toBe('');
    expect(page.host().shadowRoot.querySelector('body').className).toBe('a');
  });
});

const PASSCODE_MARK = 'tweb-boot-snapshot-passcode';
const revealed = (page: Page) => vi.waitFor(() => expect(page.host().style.opacity).toBe(''), {timeout: 3000});
const goneFrom = (page: Page) => vi.waitFor(() => expect(page.host()).toBeNull(), {timeout: 3000});

describe('boot snapshot: never shown while a passcode is set or being set', () => {
  afterEach(async() => {
    // * a deletion's second pass, waiting for its turn, is not left to run in the next test
    await navigator.locks?.request(BOOT_SNAPSHOT_LOCK, () => {});
    removeWebLocks();
    localStorage.clear();
  });

  test('revealed once nothing changes the passcode: a tab writing a snapshot meanwhile holds nothing off', async() => {
    const locks = createWebLocks();
    const written = deferred<void>();
    const writing = locks.request(BOOT_SNAPSHOT_LOCK, {mode: 'shared'}, () => written.promise);
    const page = openPage({storage: stored(), locks});
    expect(page.host().style.opacity).toBe('0');
    await revealed(page);
    written.resolve();
    await writing;
  });

  test('a reload while the passcode goes on - the slot\'s record still in the clear: never revealed, and taken away', async() => {
    // * the tab turning it on, the worker encrypting the accounts, and a worker waiting for the readers to let go
    const cases: ((locks: LockManager, done: Promise<void>) => Promise<unknown>)[] = [
      (locks, done) => locks.request(BOOT_SNAPSHOT_LOCK, () => done),
      (locks, done) => locks.request(PASSCODE_CHANGE_LOCK, () => done),
      (locks, done) => Promise.all([
        locks.request(PASSCODE_CHANGE_LOCK, {mode: 'shared'}, () => done),
        locks.request(PASSCODE_CHANGE_LOCK, () => {})
      ])
    ];
    for(const hold of cases) {
      const locks = createWebLocks();
      const done = deferred<void>();
      const holding = hold(locks, done.promise);
      const page = openPage({storage: stored(), locks});
      expect(page.host().style.opacity).toBe('0');
      await goneFrom(page);
      done.resolve();
      await holding;
    }
  });

  test('the passcode marked on by a tab (being turned on, or on as a tab last knew): not shown', () => {
    expect(openPage({storage: {...stored(), [PASSCODE_MARK]: '1'}}).host()).toBeNull();
  });

  test('without Web Locks, which tell no change under way: not revealed', async() => {
    await goneFrom(openPage({storage: stored(), locks: null}));
  });

  test('what changes while it waits for its styles is asked again as it is revealed: never revealed then', async() => {
    const changes: [string, (page: Page, locks: LockManager) => unknown][] = [
      // * the slot taken by another account, or signed out of, in another tab
      ['another account', (page) => page.window.localStorage.setItem('account1', JSON.stringify({userId: '43'}))],
      ['signed out', (page) => page.window.localStorage.removeItem('account1')],
      // * the snapshot deleted (a removed row), or written anew over it
      ['deleted', (page) => page.window.localStorage.removeItem(KEY)],
      ['replaced', (page) => page.window.localStorage.setItem(KEY, JSON.stringify(record({html: '<div id="column-left"></div>'})))],
      ['marked', (page) => page.window.localStorage.setItem(PASSCODE_MARK, '1')],
      // * a tab starts turning the passcode on after the page has asked nothing yet of the locks
      ['locked', (page, locks) => locks.request(BOOT_SNAPSHOT_LOCK, () => new Promise(() => {}))]
    ];
    for(const [name, change] of changes) {
      const locks = createWebLocks();
      const page = openPage({storage: stored(), locks});
      expect(page.host().style.opacity, name).toBe('0');
      // * in the same tab, so no storage event tells it: only the check before revealing does
      change(page, locks);
      const shown = vi.fn();
      new page.window.MutationObserver(() => page.host()?.style.opacity === '' && shown()).observe(page.host(), {attributes: true});
      await goneFrom(page);
      expect(shown, name).not.toHaveBeenCalled();
    }
  });

  test('the slot taken by another account in another tab while it waits: gone at once', () => {
    const page = openPage({storage: stored()});
    page.window.localStorage.setItem('account1', JSON.stringify({userId: '43'}));
    page.window.dispatchEvent(new page.window.StorageEvent('storage', {key: 'account1', newValue: JSON.stringify({userId: '43'})}));
    expect(page.host()).toBeNull();
  });

  test('another tab marks the passcode on, or deletes the snapshots, while it is up: gone at once', async() => {
    for(const change of [{key: PASSCODE_MARK, newValue: '1'}, {key: KEY, newValue: null as string}, {key: null as string}]) {
      const page = openPage({storage: stored()});
      await revealed(page);
      // * the storage as the event finds it, changed
      if(change.key === PASSCODE_MARK) page.window.localStorage.setItem(PASSCODE_MARK, '1');
      if(change.key === KEY) page.window.localStorage.removeItem(KEY);
      page.window.dispatchEvent(new page.window.StorageEvent('storage', change));
      expect(page.host()).toBeNull();
    }
  });

  test('another tab deletes the snapshot and writes a fresh one before this tab hears of it: gone, the deletion is what counts', async() => {
    const page = openPage({storage: stored()});
    await revealed(page);
    // * the storage as the event finds it: written anew since
    page.window.localStorage.setItem(KEY, JSON.stringify(record({html: '<div id="column-left"></div>'})));
    page.window.dispatchEvent(new page.window.StorageEvent('storage', {key: KEY, newValue: null}));
    expect(page.host()).toBeNull();
  });

  test('with the keyboard layer on, the keyboard\'s focus in the real column takes it away', () => {
    const focusIn = (page: Page, visible: boolean) => {
      const document = page.window.document;
      const column = document.createElement('div');
      column.id = 'column-left';
      column.innerHTML = '<button></button>';
      document.getElementById('main-columns').append(column);
      const button = column.firstElementChild;
      button.matches = ((selector: string) => selector === ':focus-visible' ? visible : false) as any;
      button.dispatchEvent(new page.window.FocusEvent('focusin', {bubbles: true}));
    };

    let page = openPage({storage: stored(), url: 'http://localhost/?a11y=1'});
    focusIn(page, false);
    expect(page.host()).toBeTruthy();
    focusIn(page, true);
    expect(page.host()).toBeNull();
    // * without the layer, nothing is changed
    page = openPage({storage: stored()});
    focusIn(page, true);
    expect(page.host()).toBeTruthy();
  });

  test('a start that finds a change under way, or the passcode on, takes one on the screen away at once', async() => {
    const locks = installWebLocks();
    const read = vi.fn(async() => false);
    // * as the app's start does (src/index.ts)
    const start = (page: Page) => settleBootSnapshotOnStart(read, page.api);

    // * nothing under way, the passcode off: it stays, and a mark left over goes
    let page = openPage({storage: stored(), locks});
    await revealed(page);
    localStorage.setItem(PASSCODE_MARK, '1');
    await start(page);
    expect(isPasscodeMarked()).toBe(false);
    expect(page.host()).toBeTruthy();

    // * the worker's change begins once it is up: taken away, without waiting for the change; the setting is read once
    // * the change is done - here turned off: no mark, and the snapshot kept for the next start
    localStorage.setItem(KEY, '{}');
    const done = deferred<void>();
    const changing = locks.request(PASSCODE_CHANGE_LOCK, () => done.promise);
    read.mockClear();
    const starting = start(page);
    await vi.waitFor(() => expect(page.host()).toBeNull());
    expect(read).not.toHaveBeenCalled();
    expect(isPasscodeMarked()).toBe(false);
    done.resolve();
    await changing;
    expect(await starting).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(isPasscodeMarked()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('{}');

    // * a change that leaves the passcode on: marked once it is read, and every snapshot goes
    const again = deferred<void>();
    const changingAgain = locks.request(PASSCODE_CHANGE_LOCK, () => again.promise);
    read.mockResolvedValue(true);
    const startingAgain = settleBootSnapshotOnStart(read, undefined);
    await pause(0);
    expect(isPasscodeMarked()).toBe(false);
    again.resolve();
    await changingAgain;
    expect(await startingAgain).toBe(false);
    expect(isPasscodeMarked()).toBe(true);
    expect(localStorage.getItem(KEY)).toBeNull();
    localStorage.removeItem(PASSCODE_MARK);

    // * the change is done and the passcode on
    page = openPage({storage: stored(), locks});
    await revealed(page);
    await start(page);
    expect(page.host()).toBeNull();
    expect(isPasscodeMarked()).toBe(true);
  });

  test('a start while another tab deletes a snapshot (its lock held alone a moment) is no passcode change: nothing marked, the others kept', async() => {
    const locks = installWebLocks();
    const read = vi.fn(async() => false);
    const other = getBootSnapshotKey(2);
    localStorage.setItem(other, '{}');
    // * another tab's deletion of slot 3's, its second pass holding the lock alone
    const deleted = deferred<void>();
    const deleting = locks.request(BOOT_SNAPSHOT_LOCK, () => deleted.promise);
    const page = openPage({storage: stored(), locks});
    const starting = settleBootSnapshotOnStart(read, page.api);
    await pause(0);
    expect(read).not.toHaveBeenCalled();
    deleted.resolve();
    await deleting;
    expect(await starting).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(isPasscodeMarked()).toBe(false);
    expect(localStorage.getItem(other)).toBe('{}');
    // * a later start writes again: nothing holds the tabs off
    expect(await whileNoPasscodeChange(() => true)).toBe(true);
  });
});

/** The left column, `#column-left`, of `markup` in the document */
function mountColumn(markup: string) {
  const column = document.createElement('div');
  column.id = 'column-left';
  column.innerHTML = markup;
  document.body.append(column);
  return column;
}

/** What `use` makes of the left column of `markup`, in the document only meanwhile */
function withColumn<T>(markup: string, use: (column: HTMLElement) => T) {
  const column = mountColumn(markup);
  try {
    return use(column);
  } finally {
    column.remove();
  }
}

/** The column of `markup` as the writer takes it, `maxRows` rows at most */
function serializeFixture(markup: string, maxRows = 10) {
  return withColumn(markup, (column) => serializeColumn(column, {bottom: 1000, maxRows, picture: () => 'data:image/png;base64,AAAA'}));
}

describe('boot snapshot: what the writer takes of the column', () => {
  test('nothing while the list is held unseen till the folders are in', async() => {
    const {isColumnAsAtStart} = await import('@lib/bootSnapshot/writer');
    withColumn('<div class="sidebar-slider-item item-main active"><div id="chatlist-container" class="active">' +
      '<div id="folders-container" class="is-list-held"></div></div></div>', (column) => {
      expect(isColumnAsAtStart(column)).toBe(false);
      column.querySelector('#folders-container').classList.remove('is-list-held');
      expect(isColumnAsAtStart(column)).toBe(true);
    });
  });

  test('nothing while chats are selected, nor while the selection\'s header fades out', async() => {
    const {isColumnAsAtStart} = await import('@lib/bootSnapshot/writer');
    withColumn('<div class="sidebar-slider-item item-main active"><div class="sidebar-header"></div>' +
      '<div class="sidebar-header chatlist-selection-header"></div><div id="chatlist-container" class="active">' +
      '<div id="folders-container"><a class="chatlist-chat has-select-checkbox"></a></div></div></div>', (column) => {
      expect(isColumnAsAtStart(column)).toBe(false);
      column.querySelector('.chatlist-selection-header').remove();
      expect(isColumnAsAtStart(column)).toBe(true);
    });
  });

  test('the folders\' strip as shown: All Chats\' tab under a hidden strip (no folders of one\'s own) is none', () => {
    const column = document.createElement('div');
    column.innerHTML = '<div class="folders-tabs-scrollable hide"><div class="menu-horizontal-div"><div>All</div></div></div>';
    const restore = hiddenUnderHide(window);
    try {
      expect(getShownFolderTab(column)).toBeUndefined();
      column.firstElementChild.classList.remove('hide');
      expect(getShownFolderTab(column)?.textContent).toBe('All');
      expect(getShownFolderTab(document.createElement('div'))).toBeUndefined();
      expect(getShownFolderTab(null)).toBeUndefined();
    } finally {
      restore();
    }
  });

  test('the rows on the screen, up to the limit, with their chats\' ids and pictures as data URLs', () => {
    const {html, rows} = serializeFixture('<style>.x {--a: 1px}</style>' + Array.from({length: 5}, (_, i) =>
      `<a class="chatlist-chat" href="#${i}" data-peer-id="${i + 1}" onclick="x()"><img class="avatar-photo" src="blob:x"><canvas></canvas><span class="user-title">${i}</span></a>`
    ).join(''), 3);
    expect(rows).toBe(3);
    expect(html).toMatch(/<style>\.boot-snapshot \.x \{ ?--a: 1px;? ?\}<\/style>/);
    expect(html.match(/data-snapshot-peer="(\d)"/g)).toEqual(['data-snapshot-peer="1"', 'data-snapshot-peer="2"', 'data-snapshot-peer="3"']);
    expect(html).not.toMatch(/canvas|blob:|onclick|href|data-peer-id/);
    expect(html).toContain('src="data:image/png;base64,AAAA"');
  });

  test('one capture at a time: a change between its two idle slices starts none beside it, the next comes the interval after the last began, written or not', async() => {
    // * the page's idle moments, run when the test says; the passcode asked once per capture; the write itself
    const idle: (() => void)[] = [];
    const runIdle = async() => {
      while(idle.length) {
        idle.shift()();
        await vi.advanceTimersByTimeAsync(0);
      }
    };
    const captures = vi.fn(async() => false);
    const writes = vi.fn(async() => true);
    vi.resetModules();
    vi.doMock('@helpers/schedulers/whenIdle', () => ({default: (callback: () => void) => {
      idle.push(callback);
      return () => indexOfAndSplice(idle, callback);
    }}));
    vi.doMock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: captures}}));
    vi.doMock('@lib/bootSnapshot/lock', () => ({storeBootSnapshot: writes}));
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
    onTestFinished(() => {
      vi.useRealTimers();
      ['@helpers/schedulers/whenIdle', '@lib/passcode/deferredIsUsingPasscode', '@lib/bootSnapshot/lock'].forEach((path) => vi.doUnmock(path));
      localStorage.clear();
    });

    localStorage.setItem('account1', ACCOUNT);
    localStorage.setItem(BOOT_THEME_KEY, JSON.stringify({scheme: 'light'}));
    const {default: rootScope} = await import('@lib/rootScope');
    rootScope.myId = (42).toPeerId();
    const column = mountColumn('<div class="sidebar-slider-item item-main active"><div id="chatlist-container" class="active">' +
      '<div id="folders-container"><a class="chatlist-chat" data-peer-id="7"><span class="user-title">Saved</span></a></div></div></div>');
    onTestFinished(() => column.remove());
    column.getBoundingClientRect = () => ({left: 0, top: 0, right: 360, bottom: 600, width: 360, height: 600}) as DOMRect;

    const {startBootSnapshotWriter} = await import('@lib/bootSnapshot/writer');
    startBootSnapshotWriter({version: VERSION} as BootSnapshotApi);
    await vi.advanceTimersByTimeAsync(3000);
    // * the first slice: the capture starts and waits for its second
    idle.shift()();
    await vi.advanceTimersByTimeAsync(0);
    expect(captures).toHaveBeenCalledTimes(1);
    expect(idle).toHaveLength(1);

    // * the column changes meanwhile: no second capture beside it
    column.querySelector('.user-title').textContent = 'Saved Messages';
    await vi.advanceTimersByTimeAsync(3000);
    expect(idle).toHaveLength(1);
    await runIdle();
    expect(captures).toHaveBeenCalledTimes(1);
    expect(writes).toHaveBeenCalledTimes(1);

    // * the change is taken up once it is written, not before the interval since
    await vi.advanceTimersByTimeAsync(3000);
    await runIdle();
    expect(captures).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10000);
    await runIdle();
    expect(captures).toHaveBeenCalledTimes(2);
    // * the first had taken the change already as it serialized: the same is not written again
    expect(writes).toHaveBeenCalledTimes(1);

    // * a capture that wrote nothing counts as one too: the next waits the interval since that one began
    column.querySelector('.user-title').textContent = 'Saved';
    await vi.advanceTimersByTimeAsync(3000);
    await runIdle();
    expect(captures).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10000);
    await runIdle();
    expect(captures).toHaveBeenCalledTimes(3);
    expect(writes).toHaveBeenCalledTimes(2);
  });
});

describe('boot snapshot: nothing the list conceals', () => {
  const serialize = (markup: string) => serializeFixture(markup).html;

  test('a row that shows something for a moment only (a bot\'s answer as it streams): left out, as the next start has not got it', () => {
    const {html, rows} = serializeFixture(`<a class="chatlist-chat ${SNAPSHOT_SKIP_CLASS}" data-peer-id="1"><span class="dialog-subtitle">half an answer</span></a>` +
      '<a class="chatlist-chat" data-peer-id="2"><span class="user-title">Saved</span></a>');
    expect(rows).toBe(1);
    expect(html).not.toContain('half an answer');
    expect(html).toContain('data-snapshot-peer="2"');
  });

  test('a row whose last message was deleted: left out till another preview is painted in it, or it goes', async() => {
    // * kept for the writer only, which runs with the snapshot on: a page started with it on
    localStorage.setItem(KEPT_FLAGS_KEY, JSON.stringify(['snapshot']));
    vi.resetModules();
    onTestFinished(() => localStorage.removeItem(KEPT_FLAGS_KEY));
    const {isDeletedPreviewShown} = await import('@lib/bootSnapshot/writer');
    const {default: rootScope} = await import('@lib/rootScope');
    const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
    // * the list on the screen and what its rows last finished painting (appDialogsManager's `lastMessageRenderKey`)
    const doms = new Map<number, {listEl: HTMLElement, lastMessageRenderKey?: string}>();
    const renderKey = (peerId: number, mid: number) => [peerId, false, '', '', '', false, false, '', '', '', '', 'message', peerId, mid, 1700000000].join('\x01');
    registerHotReloadGuard({appDialogsManager: {xd: {
      getDialogKeyFromElement: (element: HTMLElement) => +element.dataset.peerId,
      getDialogDom: (key: number) => doms.get(key)
    }} as any});
    const markup = '<a class="chatlist-chat" data-peer-id="7"><span class="dialog-subtitle">deleted one</span></a>' +
      '<a class="chatlist-chat" data-peer-id="8"><span class="dialog-subtitle">kept</span></a>';
    const serialize = () => {
      const column = document.createElement('div');
      column.innerHTML = markup;
      document.body.append(column);
      try {
        for(const row of column.querySelectorAll<HTMLElement>('.chatlist-chat')) {
          const peerId = +row.dataset.peerId;
          doms.set(peerId, {...doms.get(peerId), listEl: row});
        }

        return serializeColumn(column, {bottom: 1000, maxRows: 10, picture: () => undefined, skipRow: isDeletedPreviewShown});
      } finally {
        column.remove();
      }
    };

    doms.set(7, {listEl: undefined, lastMessageRenderKey: renderKey(7, 70)});
    doms.set(8, {listEl: undefined, lastMessageRenderKey: renderKey(8, 80)});
    // * chat 7's last message goes, and its row waits for the one before it from the server; one of 8's earlier ones goes
    rootScope.dispatchEventSingle('history_delete', {peerId: 7 as PeerId, msgs: new Set([70])});
    rootScope.dispatchEventSingle('history_delete', {peerId: 8 as PeerId, msgs: new Set([79])});
    let {html, rows} = serialize();
    expect(rows).toBe(1);
    expect(html).not.toContain('deleted one');
    expect(html).toContain('data-snapshot-peer="8"');

    // * its subtitle being painted again, of the deleted one still or not: left out till it is done
    doms.get(7).lastMessageRenderKey = undefined;
    expect(serialize().rows).toBe(1);

    // * the one before it is in: taken again, and the chat let go of
    doms.get(7).lastMessageRenderKey = renderKey(7, 69);
    ({html, rows} = serialize());
    expect(rows).toBe(2);
    expect(html).toContain('data-snapshot-peer="7"');
    doms.get(7).lastMessageRenderKey = renderKey(7, 70);
    expect(serialize().rows).toBe(2);
  });

  test('what is unseen by `visibility: hidden` (the list held till the folders are in): left out', () => {
    const restore = hiddenUnderHide(window);
    try {
      const {html, rows} = serializeFixture('<div id="folders-container" style="visibility: hidden">' +
        '<a class="chatlist-chat" data-peer-id="1"><span class="user-title">Held</span></a></div>');
      expect(rows).toBe(0);
      expect(html).not.toContain('Held');
    } finally {
      restore();
    }
  });

  test('what is taken is what the allowlist keeps of it: the reader finds the same', () => {
    const html = serialize('<style>.a {color: red} @import url(https://evil/x.css);</style><style>.b {color: red}</style>' +
      '<a class="chatlist-chat" data-peer-id="1" onclick="x()" href="#1"><custom-emoji-element class="custom-emoji">x</custom-emoji-element>' +
      '<iframe src="https://evil"></iframe><svg viewBox="0 0 1 1"><foreignObject><div>x</div></foreignObject><path d="M0"></path></svg>' +
      '<div style="background: url(https://evil/x.png); color: red">&lt;b&gt;</div></a>');
    expect(sanitizeSnapshotToString(html)).toBe(html);
    expect(html).not.toMatch(/evil|onclick|href|iframe|foreignObject|@import/);
  });

  test('media under a spoiler or marked sensitive: none of its pictures, the cover\'s thumbnail neither', () => {
    const html = serialize('<a class="chatlist-chat" data-peer-id="1"><div class="dialog-subtitle-media">' +
      '<img class="media-photo" src="blob:photo"><div class="media-spoiler-container"><img class="media-spoiler-thumbnail" src="blob:thumb">' +
      '<canvas></canvas></div></div><img class="avatar-photo" src="blob:avatar"></a>');
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain('class="avatar-photo"');
    expect(html).toContain('class="dialog-subtitle-media"');
    expect(html).not.toMatch(/media-photo|media-spoiler-thumbnail/);
  });

  test('a text spoiler: its letters scrambled, whatever they are, without the dust that covered them', () => {
    const secret = 'the secret';
    const html = serialize('<a class="chatlist-chat" data-peer-id="1"><span class="dialog-subtitle">Hi ' +
      `<span class="bluff-spoiler"><span class="bluff-spoiler-letter">${secret}</span><canvas class="bluff-spoiler-canvas"></canvas></span>` +
      ` <span class="spoiler"><span class="spoiler-text">${secret}</span></span>` +
      ` <span class="is-markup" data-markup="markup-spoiler">${secret}</span> bye</span></a>`);
    expect(html).not.toContain('secret');
    expect(html).toContain('Hi ');
    expect(html).toContain(' bye');
    // * as many letters, in the same place
    expect(html.match(/<span class="bluff-spoiler-letter">([^<]*)<\/span>/)[1]).toHaveLength(secret.length);
  });
});

describe('boot snapshot: none written back once deleted', () => {
  test('a deletion takes every account\'s, and a snapshot made before it is not written', () => {
    seedBootSnapshots();
    const made = getBootSnapshotEpoch();
    expect(isBootSnapshotEpoch(made)).toBe(true);
    deleteBootSnapshots();
    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
    expect(isBootSnapshotEpoch(made)).toBe(false);
  });

  test('a write another tab had checked before the deletion lands before it, not after: nothing is written back', async() => {
    const locks = installWebLocks();
    try {
      // * another tab's write, its checks passed against storage that had not seen this tab's deletion yet: its
      // * `setItem` lands after this tab's own
      const landed = deferred<void>();
      const writing = locks.request(BOOT_SNAPSHOT_LOCK, {mode: 'shared'}, async() => {
        await landed.promise;
        localStorage.setItem(KEY, '{"userId": "42"}');
      });
      seedBootSnapshots();
      deleteBootSnapshots();
      expect(storedBootSnapshots()).toEqual([null, null, null, null]);
      landed.resolve();
      await writing;
      await vi.waitFor(() => expect(storedBootSnapshots()).toEqual([null, null, null, null]));
    } finally {
      removeWebLocks();
      localStorage.clear();
    }
  });

  test('the start takes those of the slots signed out of, or into by another user, whichever slot it shows', () => {
    const own = JSON.stringify({userId: '42'});
    seedBootSnapshots(own);
    localStorage.setItem(getBootSnapshotKey(4), 'not a snapshot');
    purgeBootSnapshotsOfOthers({1: {userId: 42}, 2: {}, 3: {userId: 43}, 4: {userId: 42}});
    expect(storedBootSnapshots()).toEqual([own, null, null, null]);
    localStorage.clear();
  });
});

// * a tab of the site of its own: the same storage and Web Locks, its own modules
async function openTab() {
  vi.resetModules();
  return import('@lib/bootSnapshot/lock');
}

const value = () => JSON.stringify(record());

describe('boot snapshot: none kept in the clear with a passcode, whichever tab writes it and whichever closes', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('account1', ACCOUNT);
    installWebLocks();
  });
  afterEach(async() => {
    // * a deletion's second pass, waiting for its turn, is not left to run in the next test
    await navigator.locks?.request(BOOT_SNAPSHOT_LOCK, () => {});
    localStorage.clear();
    removeWebLocks();
  });

  /** The passcode going on in a tab of its own, held until `asked` is resolved; what it deletes is gone once it holds */
  async function turnPasscodeOn() {
    const tab = await openTab();
    const asked = deferred<void>();
    const held = deferred<void>();
    const turning = tab.whileTurningPasscodeOn(() => {
      held.resolve();
      return asked.promise;
    });
    await held.promise;
    return {asked, turning};
  }

  /** The MTProto worker that makes the change, holding its lock as it does (`announcePasscodeChange`) until `encrypted` */
  async function changeInWorker() {
    const {announcePasscodeChange} = await import('@config/broadcastChannel');
    const encrypted = deferred<void>();
    const started = deferred<void>();
    const changing = announcePasscodeChange({emit: () => {}} as any, () => {
      started.resolve();
      return encrypted.promise;
    });
    await started.promise;
    return {encrypted, changing};
  }

  test('a tab that starts while another turns the passcode on writes nothing, and nothing is left to settle', async() => {
    localStorage.setItem(KEY, '{}');
    const {asked, turning} = await turnPasscodeOn();
    expect(storedBootSnapshots()).toEqual([null, null, null, null]);

    // * it reads the passcode off (not on yet), captures and writes
    const starting = await openTab();
    expect(await starting.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);

    // * the change ends: the slot's record is encrypted
    localStorage.removeItem('account1');
    asked.resolve();
    await turning;
    expect(await starting.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
  });

  test('the tab that asked closes while the worker still encrypts: nothing is written till the worker is done', async() => {
    const {asked, turning} = await turnPasscodeOn();
    const {encrypted, changing} = await changeInWorker();
    // * the tab is gone: the browser lets go of its lock
    asked.resolve();
    await turning;

    const tab = await openTab();
    expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);

    localStorage.removeItem('account1');
    encrypted.resolve();
    await changing;
    expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
  });

  test('a write racing the passcode going on: written before the deletion, or not at all', async() => {
    const tab = await openTab();
    const enabling = await openTab();
    const asked = deferred<void>();

    // * asked for first: it is written, then the change deletes it
    const first = tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch());
    const turning = enabling.whileTurningPasscodeOn(async() => {
      expect(storedBootSnapshots()).toEqual([null, null, null, null]);
      await asked.promise;
    });
    // * asked for once the change waits for its turn: not written
    const second = tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch());
    expect(await first).toBe(true);
    expect(await second).toBe(false);
    await vi.waitFor(() => expect(storedBootSnapshots()).toEqual([null, null, null, null]));

    asked.resolve();
    await turning;
  });

  test('a deletion that finds none kept while another tab, past its checks, is about to write: what it writes does not stay', async() => {
    const tab = await openTab();
    const {deleteLeftBootSnapshots} = await import('@lib/bootSnapshot/common');
    // * the other tab's deletion lands between this one's last checks and its write: nothing kept yet, so it takes no lock
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function(this: Storage, key: string, value: string) {
      if(key === KEY) {
        spy.mockRestore();
        deleteLeftBootSnapshots();
      }

      return setItem.call(this, key, value);
    });
    try {
      expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
    } finally {
      spy.mockRestore();
    }

    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
  });

  test('written once nothing holds them off, for the account in the slot only, its record in the clear', async() => {
    const tab = await openTab();
    expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)).userId).toBe('42');
    // * a snapshot made before a deletion
    const made = getBootSnapshotEpoch();
    deleteBootSnapshots();
    expect(await tab.storeBootSnapshot(1, '42', value(), made)).toBe(false);
    // * a tab has marked the passcode on
    localStorage.setItem(PASSCODE_MARK, '1');
    expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
    localStorage.removeItem(PASSCODE_MARK);
    for(const account of [undefined, JSON.stringify({userId: '43'}), 'v1:encrypted']) {
      account ? localStorage.setItem('account1', account) : localStorage.removeItem('account1');
      expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
    }

    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
  });

  test('none without Web Locks', async() => {
    removeWebLocks();
    const tab = await openTab();
    expect(await tab.storeBootSnapshot(1, '42', value(), getBootSnapshotEpoch())).toBe(false);
  });
});


describe('boot snapshot: what the app does with it', () => {
  let api: {committed: ReturnType<typeof vi.fn>, remove: ReturnType<typeof vi.fn>, recheck: ReturnType<typeof vi.fn>};
  beforeEach(() => {
    vi.resetModules();
    api = {committed: vi.fn(), remove: vi.fn(), recheck: vi.fn()};
    Object.defineProperty(window, 'tgBootSnapshot', {
      configurable: true,
      value: {version: '', isShown: () => true, onRemove: () => {}, ...api}
    });
  });
  afterEach(() => {
    delete (window as any).tgBootSnapshot;
    localStorage.clear();
    document.documentElement.dir = '';
  });

  test('one still unseen holds no skeleton off, and its going is told of', async() => {
    const onRemove = vi.fn();
    Object.defineProperty(window, 'tgBootSnapshot', {configurable: true, value: {version: '', isShown: () => false, onRemove, ...api}});
    const {isBootSnapshotShown, onSnapshotGone} = await import('@lib/bootSnapshot');
    expect(isBootSnapshotShown()).toBe(false);
    const gone = vi.fn();
    onSnapshotGone(gone);
    expect(onRemove).toHaveBeenCalledWith(gone);
  });

  test('an account switch takes it away at once', async() => {
    const {onAccountSwitchStart} = await import('@lib/bootSnapshot');
    onAccountSwitchStart();
    expect(api.remove).toHaveBeenCalledWith('switch');
  });

  test('the list on the screen hands over with its last page: the start\'s folder may open after another\'s', async() => {
    const {onChatListFirstPage} = await import('@lib/bootSnapshot');
    const {default: rootScope} = await import('@lib/rootScope');
    const addEventListener = vi.spyOn(rootScope, 'addEventListener');
    onChatListFirstPage(0);
    const listeners = addEventListener.mock.calls.length;
    onChatListFirstPage(5);
    expect(api.committed.mock.calls).toEqual([[0], [5]]);
    // * what the app does from the first page on is done once
    expect(addEventListener.mock.calls.length).toBe(listeners);
    addEventListener.mockRestore();
  });

  // * the page as it starts: Modes, and the module with it, made of what is kept for the site now
  const loadWithFlag = async(on: boolean) => {
    if(on) localStorage.setItem(KEPT_FLAGS_KEY, JSON.stringify(['snapshot']));
    else localStorage.removeItem(KEPT_FLAGS_KEY);
    vi.resetModules();
    const writer = {startBootSnapshotWriter: vi.fn()};
    vi.doMock('@lib/bootSnapshot/writer', () => writer);
    onTestFinished(() => vi.doUnmock('@lib/bootSnapshot/writer'));
    return {writer, module: await import('@lib/bootSnapshot')};
  };

  test('the writer starts after the first page only with the snapshot on', async() => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    Object.defineProperty(window, 'tgBootSnapshot', {configurable: true, value: {version: 'v', isShown: () => true, onRemove: () => {}, ...api}});
    for(const on of [false, true]) {
      const {writer, module} = await loadWithFlag(on);
      module.onChatListFirstPage(3);
      await vi.runAllTimersAsync();
      expect(writer.startBootSnapshotWriter, String(on)).toHaveBeenCalledTimes(on ? 1 : 0);
    }
  });

  test('with the snapshot off, turning a passcode on leaves the snapshots alone: there are none to keep from the clear', async() => {
    for(const on of [false, true]) {
      await loadWithFlag(on);
      const {default: rootScope} = await import('@lib/rootScope');
      localStorage.setItem(getBootSnapshotKey(1), '{}');
      rootScope.dispatchEventSingle('toggle_using_passcode', true);
      expect(isPasscodeMarked(), String(on)).toBe(on);
      expect(localStorage.getItem(getBootSnapshotKey(1)) === null, String(on)).toBe(on);
      localStorage.clear();
    }
  });

  test('a start with the snapshot off deletes what one with it on left, and takes no lock when nothing is left', async() => {
    const {deleteLeftBootSnapshots} = await import('@lib/bootSnapshot/common');
    const request = vi.fn(() => Promise.resolve());
    const restoreLocks = stubWebLocks({request});
    try {
      deleteLeftBootSnapshots();
      expect(request).not.toHaveBeenCalled();
      expect(api.recheck).not.toHaveBeenCalled();

      localStorage.setItem(getBootSnapshotKey(3), '{}');
      deleteLeftBootSnapshots();
      expect(storedBootSnapshots()).toEqual([null, null, null, null]);
      expect(request).toHaveBeenCalledTimes(1);
      // * and the one on the screen, were it shown
      expect(api.recheck).toHaveBeenCalledTimes(1);
    } finally {
      restoreLocks();
    }
  });

  test('a deletion takes the one on this tab\'s screen too, if it was of it (a tab hears no storage event of its own)', () => {
    deleteBootSnapshots([2]);
    expect(api.recheck).toHaveBeenCalledTimes(1);
  });

  test('a language of the other direction takes every snapshot, the start\'s first apply included: the next start is laid out in it, and the one on the screen goes', async() => {
    // * src/index.ts calls it on every apply, from the first, which comes before the app's own modules are loaded
    const {dropBootSnapshotsOfOtherDirection} = await import('@lib/bootSnapshot/common');
    localStorage.setItem(getBootSnapshotKey(2), JSON.stringify(record({dir: 'ltr'})));
    document.documentElement.dir = 'ltr';
    dropBootSnapshotsOfOtherDirection();
    expect(localStorage.getItem(getBootSnapshotKey(2))).not.toBeNull();
    expect(api.recheck).not.toHaveBeenCalled();

    document.documentElement.dir = 'rtl';
    dropBootSnapshotsOfOtherDirection();
    expect(storedBootSnapshots()).toEqual([null, null, null, null]);
    expect(api.recheck).toHaveBeenCalledTimes(1);
  });
});
