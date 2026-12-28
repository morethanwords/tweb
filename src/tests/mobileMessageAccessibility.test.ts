// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, expect, it, vi} from 'vitest';
import {enableMobileMessageActions, openMobileMessageMenu, mobileMessageHoldAction, enableNativeMobileTextFocus} from '@components/chat/mobileMessageActions';
import {attachMessageNavigation, groupedDocumentCount, messageNavigationStops, setMessageHeading, updateUnreadMessageHeading, usesMobileMessageAccessibility} from '@components/chat/messageNavigation';

vi.mock('@lib/langPack', () => ({
  default: {format: (key: string) => key},
  i18n: (key: string) => Object.assign(document.createElement('span'), {textContent: key})
}));

function makeArticle(mid: number, content: string) {
  const article = document.createElement('div');
  article.className = 'bubble';
  article.setAttribute('role', 'article');
  article.dataset.mid = '' + mid;
  article.dataset.peerId = '1';
  article.tabIndex = 0;
  article.innerHTML = '<div class="bubble-content-wrapper">' + content + '</div>';
  article.scrollIntoView = vi.fn();
  return article;
}

afterEach(() => document.body.replaceChildren());

it('restores the full message bubble as the single mobile message stop, with its complete name and original visible descendants', () => {
  const article = makeArticle(1, '<p class="body">Hello</p><span class="time">12:34</span>');
  document.body.append(article);
  updateUnreadMessageHeading(article, true);
  setMessageHeading(article, 'Alice', 'Alice, Hello, 12:34');
  expect(article.getAttribute('role')).toBe('article');
  expect(article.getAttribute('aria-label')).toBe('Alice, Hello, 12:34');
  expect(article.querySelector('[aria-level="4"]')?.textContent).toBe('Alice');
  expect(article.querySelector('.body')?.closest('[aria-hidden="true"]')).toBeNull();
  expect(article.querySelector('.time')?.closest('[aria-hidden="true"]')).toBeNull();
  expect(article.querySelector('.message-a11y-mobile-primary, .message-a11y-mobile-details')).toBeNull();
  expect(messageNavigationStops(document.body)).toEqual([article.querySelector('.message-a11y-unread'), article]);
});

it('retains independent links, downloads, poll options and their original tab stops, even when another message has focus', () => {
  const first = makeArticle(1, '<p>One <a href="#url">Link</a></p><button class="download">Download</button>' +
    '<div role="radiogroup" aria-labelledby="question" aria-describedby="type"><span id="question">Question</span><span id="type">Anonymous Poll</span>' +
    '<button role="radio" tabindex="0">Yes</button><button role="radio" tabindex="-1">No</button></div>');
  const second = makeArticle(2, '<p>Two</p>');
  const history = document.createElement('div');
  history.append(first, second);
  document.body.append(history);
  setMessageHeading(first, 'Alice', 'Alice, Question, Anonymous Poll, Single choice');
  setMessageHeading(second, 'Bob', 'Bob, Two');
  const detach = attachMessageNavigation(history, true, vi.fn());
  second.focus();
  expect(first.tabIndex).toBe(0);
  expect(second.tabIndex).toBe(0);
  for(const control of first.querySelectorAll<HTMLElement>('button, a, [role="radio"], #question, #type')) {
    expect(control.closest('[aria-hidden="true"]')).toBeNull();
  }
  expect(first.querySelector<HTMLElement>('.download')?.tabIndex).toBe(0);
  expect(first.querySelector<HTMLElement>('a')?.tabIndex).toBe(0);
  expect([...first.querySelectorAll<HTMLElement>('[role="radio"]')].map(el => el.tabIndex)).toEqual([0, -1]);
  expect(messageNavigationStops(history)).toEqual([first, second]);
  first.focus();
  first.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
  expect(document.activeElement).toBe(second);
  const radio = first.querySelector<HTMLElement>('[role="radio"]')!;
  radio.focus();
  const move = new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true});
  radio.dispatchEvent(move);
  expect(move.defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(radio);
  detach();
});

it('keeps native formatted content, spoiler, fact check and dynamically added controls readable without changing normal markup', async() => {
  const article = makeArticle(1, '<div class="rich"><h3>Heading</h3><p>Long paragraph <span class="spoiler">Hidden visually</span></p></div>' +
    '<div class="fact-check"><p>Correction</p><a href="#source">Source</a></div><div class="late"></div>');
  document.body.append(article);
  setMessageHeading(article, 'Alice', 'Alice, Long paragraph');
  const detach = attachMessageNavigation(document.body, true, vi.fn());
  article.querySelector('.late')!.innerHTML = '<button>Open attachment</button>';
  await Promise.resolve();
  expect(article.querySelectorAll('[aria-hidden="true"]')).toHaveLength(0);
  for(const selector of ['.rich h3', '.rich p', '.spoiler', '.fact-check p', '.fact-check a', '.late button']) {
    expect(article.querySelector(selector)?.closest('[aria-hidden="true"]')).toBeNull();
  }
  detach();
});

it('keeps a grouped-file message as one summary and each rendered file control independently readable with its own caption', () => {
  const article = makeArticle(1, '');
  article.classList.add('is-multiple-documents');
  const wrapper = article.querySelector('.bubble-content-wrapper')!;
  for(let i = 1; i <= 3; i++) {
    const row = document.createElement('div');
    row.className = 'document-container grouped-item';
    row.dataset.mid = String(i);
    row.innerHTML = '<div class="document-wrapper"><div class="document" data-a11y-file-action="Download file ' + i +
      '" data-a11y-file-size="1 MB" data-a11y-file-state="Not downloaded"><button class="document-ico">Download</button>' +
      '<span class="document-name">File ' + i + '</span></div><div class="document-message">Caption ' + i + '</div></div>';
    wrapper.append(row);
  }
  document.body.append(article);
  expect(groupedDocumentCount(article, new Map([['1', 'Caption 1'], ['2', 'Caption 2'], ['3', 'Caption 3']]))).toBe(3);
  setMessageHeading(article, 'Alice', 'Alice, File 1, File 2, File 3');
  const detach = attachMessageNavigation(document.body, true, vi.fn());
  const controls = [...article.querySelectorAll<HTMLButtonElement>('.document-ico')];
  expect(messageNavigationStops(document.body)).toEqual([article]);
  expect(controls.map(el => el.getAttribute('aria-label'))).toEqual([
    'Download file 1, Caption 1, 1 MB, Not downloaded',
    'Download file 2, Caption 2, 1 MB, Not downloaded',
    'Download file 3, Caption 3, 1 MB, Not downloaded'
  ]);
  expect(controls.every(el => el.tabIndex === 0 && !el.closest('[aria-hidden="true"]'))).toBe(true);
  detach();
});

it('does not transform a normal-mode bubble or change desktop heading semantics', () => {
  const normal = makeArticle(1, '<p>Normal</p>');
  normal.removeAttribute('tabindex');
  const desktop = makeArticle(2, '<p>Desktop</p>');
  document.body.append(normal, desktop);
  setMessageHeading(desktop, 'Alice', 'Desktop');
  expect(normal.getAttribute('role')).toBe('article');
  expect(normal.hasAttribute('tabindex')).toBe(false);
  expect(normal.hasAttribute('aria-label')).toBe(false);
  expect(normal.querySelector('[aria-level="4"]')).toBeNull();
  expect(desktop.querySelector('[aria-level="4"]')?.textContent).toBe('Alice');
  expect(desktop.getAttribute('aria-label')).toBe('Desktop');
});

it('retains mobile viewport behavior for desktop-UA touch-only browsers but not desktop keyboards', () => {
  expect(usesMobileMessageAccessibility(true, 0, false)).toBe(true);
  expect(usesMobileMessageAccessibility(false, 5, true)).toBe(true);
  expect(usesMobileMessageAccessibility(false, 5, false)).toBe(false);
  expect(usesMobileMessageAccessibility(false, 0, true)).toBe(false);
});

it('uses the existing article as the mobile menu action, without an extra options focus', () => {
  const article = makeArticle(1, '<p>Hello <a href="#url">Link</a></p><button class="download">Download</button>');
  const history = document.createElement('div');
  history.className = 'bubbles';
  history.append(article);
  document.body.append(history);
  setMessageHeading(article, 'Alice', 'Alice, Hello');
  enableMobileMessageActions(article);
  enableMobileMessageActions(article);
  const wrapper = article.querySelector('.bubble-content-wrapper');
  const menu = vi.fn((event: Event) => expect(event.target).toBe(wrapper));
  history.addEventListener('contextmenu', menu);
  const detach = attachMessageNavigation(history, true, vi.fn());
  expect(article.getAttribute('aria-label')).toBe('Alice, Hello');
  expect(article.getAttribute('role')).toBe('article');
  expect(article.getAttribute('aria-haspopup')).toBe('menu');
  expect(messageNavigationStops(history)).toEqual([article]);
  expect(article.querySelectorAll('button')).toHaveLength(1);
  article.click();
  expect(menu).toHaveBeenCalledTimes(1);
  article.focus();
  for(const key of ['Enter', ' ']) {
    const press = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true});
    article.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  }
  expect(menu).toHaveBeenCalledTimes(3);
  const download = article.querySelector<HTMLButtonElement>('.download')!;
  const press = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
  download.dispatchEvent(press);
  download.click();
  expect(press.defaultPrevented).toBe(false);
  expect(menu).toHaveBeenCalledTimes(3);
  expect(mobileMessageHoldAction(article.querySelector('p'))).toBe(article);
  expect(mobileMessageHoldAction(article.querySelector('a'))).toBeUndefined();
  expect(mobileMessageHoldAction(download)).toBeUndefined();
  history.classList.add('is-selecting');
  article.click();
  expect(menu).toHaveBeenCalledTimes(3);
  expect(mobileMessageHoldAction(article.querySelector('p'))).toBeUndefined();
  detach();
});

it('routes explicit file holds to the existing file control, not a second menu button', () => {
  const article = makeArticle(1, '<div class="document-container grouped-item" data-mid="10"><div class="document-wrapper"><div class="document"><span class="document-name">First</span><button class="document-ico">Download</button></div><p>First caption</p></div></div>' +
    '<div class="document-container grouped-item" data-mid="11"><div class="document-wrapper"><div class="document"><span class="document-name">Second</span><button class="document-ico">Download</button></div><p>Second caption</p></div></div>');
  document.body.append(article);
  enableMobileMessageActions(article);
  const rows = [...article.querySelectorAll<HTMLElement>('.grouped-item')];
  const files = rows.map(row => row.querySelector<HTMLButtonElement>('.document-ico')!);
  expect(article.querySelectorAll('button')).toHaveLength(2);
  expect(mobileMessageHoldAction(rows[1].querySelector('p'))).toBe(files[1]);
  expect(mobileMessageHoldAction(rows[1].querySelector('.document-name'))).toBe(files[1]);
  expect(mobileMessageHoldAction(files[1])).toBe(files[1]);
  expect(files[1].closest('.grouped-item')?.getAttribute('data-mid')).toBe('11');
  const menu = vi.fn();
  article.addEventListener('contextmenu', menu);
  files[1].click();
  expect(menu).not.toHaveBeenCalled();
  expect(files.every(el => el.tabIndex === 0 && !el.closest('[aria-hidden="true"]'))).toBe(true);
  expect(messageNavigationStops(document.body)).toEqual([article]);
});

it('does not offer a message action on an excluded sponsored or date bubble', () => {
  for(const cls of ['is-sponsored', 'is-date']) {
    const article = makeArticle(1, '<p>Content</p>');
    article.classList.add(cls);
    enableMobileMessageActions(article);
    expect(article.hasAttribute('aria-haspopup')).toBe(false);
    expect(openMobileMessageMenu(article)).toBe(false);
  }
});

it('allows native character/word review through actual rendered text rather than a computed accessible name', () => {
  const article = makeArticle(1, '<div class="message"><span>abc 中文</span><a href="#url">Link</a></div>');
  document.body.append(article);
  setMessageHeading(article, 'Alice', 'Alice, abc 中文');
  const body = article.querySelector<HTMLElement>('.message')!;
  const original = body.firstChild;
  enableNativeMobileTextFocus(body);
  expect(body.tabIndex).toBe(0);
  expect(body.hasAttribute('aria-label')).toBe(false);
  expect(body.firstChild).toBe(original);
  expect(body.textContent).toBe('abc 中文Link');
  expect(body.querySelector('a')?.closest('[aria-hidden="true"]')).toBeNull();
  const detach = attachMessageNavigation(document.body, true, vi.fn());
  body.focus();
  expect(document.activeElement).toBe(body);
  const event = new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true, cancelable: true});
  body.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  detach();
});
