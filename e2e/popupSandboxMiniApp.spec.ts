import {expect, Frame, Locator, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox, turnAnimationsOff} from './popupSandbox.helpers';

declare global {
  interface Window {
    openedLinks: string[];
  }
}

const MINI_APP = 'https://mini-app.example/';

async function openMiniApp(page: Page, {forcePopup = false}: {forcePopup?: boolean} = {}): Promise<Frame> {
  await page.route(MINI_APP + '**', (route) => route.fulfill({contentType: 'text/html', body: `<!doctype html>
<html><body>
<input id="field" placeholder="the app's own field">
<script>
  window.post = (eventType, eventData) => parent.postMessage(JSON.stringify({eventType, eventData}), '*');
  window.events = [];
  addEventListener('message', (e) => {
    try { window.events.push(JSON.parse(e.data)); } catch(err) {}
  });
  post('web_app_ready');
</script>
</body></html>`}));

  await page.evaluate(async([url, forcePopup]) => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {botUser} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: appImManager} = await window.e2eImport('/src/lib/appImManager.ts');
    const mockManagers = getMockManagers();
    mockManagers.override({
      appAttachMenuBotsManager: {
        getAttachMenuBot: () => Promise.reject({type: 'BOT_INVALID'}),
        requestWebView: () => ({_: 'webViewResultUrl', pFlags: {}, query_id: '1', url})
      },
      appProfileManager: {
        getProfile: () => ({_: 'userFull', pFlags: {}, bot_info: {_: 'botInfo', pFlags: {}}})
      }
    });
    appImManager.managers = mockManagers.managers;
    window.openedLinks = [];
    appImManager.openUrl = (link: string) => {
      window.openedLinks.push(link);
    };
    appImManager.openWebApp({botId: botUser.id, peerId: botUser.id, main: true, noConfirmation: true, forcePopup});
  }, [MINI_APP, forcePopup] as const);

  const findFrame = () => page.frames().find((frame) => frame.url().startsWith(MINI_APP));
  await expect.poll(() => !!findFrame()).toBe(true);
  const frame = findFrame()!;
  await frame.waitForFunction(() => document.readyState === 'complete');
  return frame;
}

const isBrowserShown = (page: Page) => page.evaluate(async() => {
  const {isInAppBrowserShown} = await window.e2eImport('/src/components/browser.tsx');
  return isInAppBrowserShown();
});

const post = (frame: Frame, eventType: string, eventData?: object) => frame.evaluate(([eventType, eventData]) => {
  (window as any).post(eventType, eventData);
}, [eventType, eventData] as const);

const openAppPopup = (frame: Frame) => post(frame, 'web_app_open_popup', {
  message: 'Words of the app',
  buttons: [{type: 'ok', id: 'ok'}, {type: 'cancel', id: 'cancel'}]
});

const openedLinks = (page: Page) => page.evaluate(() => window.openedLinks);
const answers = (frame: Frame, eventType: string) => frame.evaluate((eventType) => {
  return (window as any).events.filter((event: any) => event.eventType === eventType).map((event: any) => event.eventData);
}, eventType);

test('a Mini App on screen gives way to the link it opens, one out of sight opens nothing', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  expect(await isBrowserShown(page)).toBe(true);

  await post(frame, 'web_app_open_tg_link', {path_full: '/contact?text=hello'});
  await expect.poll(() => openedLinks(page)).toEqual(['https://t.me/contact?text=hello']);
  expect(await isBrowserShown(page)).toBe(false);

  await post(frame, 'web_app_open_tg_link', {path_full: '/contact?text=again'});
  await post(frame, 'web_app_request_fullscreen');
  await expect.poll(() => answers(frame, 'fullscreen_failed')).toEqual([{error: 'UNSUPPORTED'}]);
  expect(await openedLinks(page)).toEqual(['https://t.me/contact?text=hello']);
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});

for(const forcePopup of [false, true]) test(`nothing around a Mini App's frame can be scrolled, in ${forcePopup ? 'a popup' : 'the panel, minimized too'}`, async({page}) => {
  await preparePopupSandbox(page, false);
  await openMiniApp(page, {forcePopup});
  // Firefox and Safari scroll these boxes as the app focuses a field of its own; here they are asked to directly.
  const findScrolled = () => page.locator(`iframe[src^="${MINI_APP}"]`).evaluate((iframe) => {
    const scrolled: string[] = [];
    for(let element = iframe.parentElement; element; element = element.parentElement) {
      element.scrollTop = 100;
      if(element.scrollTop) scrolled.push(`${element.className || element.tagName}: ${element.scrollTop}`);
      element.scrollTop = 0;
    }
    return scrolled;
  });
  // polled: in WebKit the popup itself is a little taller than the window while it opens
  await expect.poll(findScrolled).toEqual([]);
  if(forcePopup) return;

  await page.getByRole('button', {name: 'Minimize'}).click();
  await expect.poll(() => isBrowserShown(page)).toBe(false);
  await page.waitForTimeout(500);
  expect(await findScrolled()).toEqual([]);
});

test('a message a Mini App asks to share shows the link its card will be made from', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(() => window.popupSandbox.open('webApp/preparedMessageLinkPreview'));
  const message = page.locator('.popup.active .bubble .message');
  await expect(message).toContainText('Happy birthday!');
  const card = message.locator('.webpage');
  await expect(card).toBeVisible();
  await expect(card).toContainText('https://cards.example/your-card');
  const text = (await message.textContent())!;
  expect(text.indexOf('cards.example')).toBeLessThan(text.indexOf('Happy birthday!'));
});

test('a Mini App\'s popup is headed by its bot, whatever title the app gives it', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  const popup = page.locator('.popup-peer.active');
  const header = popup.locator('.popup-header');

  await openAppPopup(frame);
  await expect(popup).toContainText('Words of the app');
  await expect(header).toContainText('Sandbox Bot');
  await expect(header.locator('.avatar')).toHaveCount(1);
  await expect(popup).not.toContainText('Telegram');
  await popup.getByRole('button', {name: 'Cancel'}).click();
  await expect.poll(() => answers(frame, 'popup_closed')).toEqual([{button_id: 'cancel'}]);

  await post(frame, 'web_app_open_popup', {
    title: 'Telegram',
    message: 'More words of the app',
    buttons: [{type: 'ok', id: 'ok'}]
  });
  await expect(popup).toContainText('More words of the app');
  await expect(header).toContainText('Sandbox Bot');
  await expect(header).not.toContainText('Telegram');
  await expect(popup.locator('.popup-description b')).toHaveText('Telegram');
  await expect(popup.locator('.popup-description b')).toHaveAttribute('dir', 'auto');
});

test('a Mini App out of sight writes its inline query into no chat', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {botUser} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: appImManager} = await window.e2eImport('/src/lib/appImManager.ts');
    (window as any).inlineQueries = [];
    (window as any).openedChats = [];
    getMockManagers().override({
      appUsersManager: {getUser: () => ({...botUser, bot_inline_placeholder: 'Search'})},
      appMessagesManager: {canSendToPeer: () => true},
      appInlineBotsManager: {
        switchInlineQuery: (peerId: PeerId, _threadId: number, _botId: BotId, query: string) => {
          (window as any).inlineQueries.push([peerId, query]);
        }
      }
    });
    appImManager.chats.push({peerId: 4242, threadId: undefined} as any);
    appImManager.setInnerPeer = async({peerId}: {peerId: PeerId}) => {
      (window as any).openedChats.push(peerId);
    };
  });
  const inlineQueries = () => page.evaluate(() => (window as any).inlineQueries);
  const botPeerId = await page.evaluate(async() => (await window.e2eImport('/src/components/popupSandbox/fixtures.ts')).botUser.id);

  await page.getByRole('button', {name: 'Minimize'}).click();
  await expect.poll(() => isBrowserShown(page)).toBe(false);
  await post(frame, 'web_app_switch_inline_query', {query: 'from out of sight'});
  await page.waitForTimeout(500);
  expect(await inlineQueries()).toEqual([]);

  await page.getByRole('button', {name: 'Restore'}).click();
  await expect.poll(() => isBrowserShown(page)).toBe(true);
  await post(frame, 'web_app_switch_inline_query', {query: 'on screen'});
  await expect.poll(inlineQueries).toEqual([[botPeerId, 'on screen']]);
  expect(await page.evaluate(() => (window as any).openedChats)).toEqual([botPeerId]);
});

async function addClientField(page: Page, frame: Frame, into?: string) {
  await page.evaluate((into) => {
    const input = document.createElement('input');
    input.id = 'client-field';
    (into ? document.querySelector(into)! : document.body).append(input);
    input.focus();
  }, into);
  await frame.evaluate(() => {
    (window as any).read = '';
    addEventListener('keydown', (e: KeyboardEvent) => (window as any).read += e.key, true);
  });
}

async function openQuestion(page: Page) {
  await page.evaluate(async() => {
    const {default: confirmationPopup} = await window.e2eImport('/src/components/confirmationPopup.ts');
    confirmationPopup({descriptionLangKey: 'AreYouSureShareMyContactInfoBot', button: {langKey: 'OK'}}).catch(() => {});
  });
  await page.locator('.popup-peer.active').waitFor();
}

const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

for(const how of ['its field', 'its window'] as const) {
  test(`a minimized Mini App that takes the focus (${how}) gives it back to the client`, async({page}) => {
    await preparePopupSandbox(page, false);
    const frame = await openMiniApp(page);
    await page.getByRole('button', {name: 'Minimize'}).click();
    await expect.poll(() => isBrowserShown(page)).toBe(false);
    await addClientField(page, frame);

    await frame.evaluate((how) => how === 'its field' ? document.getElementById('field')!.focus() : window.focus(), how);
    await expect.poll(() => focusedId(page)).toBe('client-field');
    await page.keyboard.type('secret', {delay: 30});
    expect(await page.inputValue('#client-field')).toBe('secret');
    expect(await frame.evaluate(() => (window as any).read)).toBe('');
  });
}

test('a Mini App under a popup that takes the focus gives it back to the popup', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await openQuestion(page);
  await addClientField(page, frame, '.popup-peer.active .popup-container');

  await frame.evaluate(() => document.getElementById('field')!.focus());
  await expect.poll(() => focusedId(page)).toBe('client-field');
  await page.keyboard.type('secret', {delay: 30});
  expect(await page.inputValue('#client-field')).toBe('secret');
  expect(await frame.evaluate(() => (window as any).read)).toBe('');
});

test('a Mini App on screen keeps the focus it takes', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await addClientField(page, frame);

  await frame.evaluate(() => document.getElementById('field')!.focus());
  await page.waitForTimeout(300);
  expect(await focusedId(page)).toBe('IFRAME');
  await page.keyboard.type('hello', {delay: 30});
  expect(await frame.evaluate(() => (document.getElementById('field') as HTMLInputElement).value)).toBe('hello');
});

test('a Mini App under a popup that takes the focus does not hand it to a field the popup covers', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await addClientField(page, frame);
  await openQuestion(page);

  await frame.evaluate(() => document.getElementById('field')!.focus());
  await expect.poll(() => focusedId(page)).toBe('BODY');
  await page.keyboard.type('secret', {delay: 30});
  expect(await page.inputValue('#client-field')).toBe('');
  expect(await frame.evaluate(() => (window as any).read)).toBe('');
});

test('Tab does not walk into a minimized Mini App', async({page}) => {
  await preparePopupSandbox(page, false);
  await openMiniApp(page);
  await page.getByRole('button', {name: 'Minimize'}).click();
  await expect.poll(() => isBrowserShown(page)).toBe(false);

  const restore = page.getByRole('button', {name: 'Restore'});
  await restore.focus();
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  expect(await focusedId(page)).not.toBe('IFRAME');
  expect(await restore.evaluate((button) => button.ownerDocument.activeElement === button)).toBe(false);
});

test('a Mini App put away while its inline query waits writes into no chat', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {botUser} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: appImManager} = await window.e2eImport('/src/lib/appImManager.ts');
    (window as any).inlineQueries = [];
    getMockManagers().override({
      appUsersManager: {getUser: () => new Promise((resolve) => setTimeout(() => resolve({...botUser, bot_inline_placeholder: 'Search'}), 1000))},
      appInlineBotsManager: {
        switchInlineQuery: (peerId: PeerId, _threadId: number, _botId: BotId, query: string) => {
          (window as any).inlineQueries.push([peerId, query]);
        }
      }
    });
    appImManager.chats.push({peerId: 4242, threadId: undefined} as any);
  });

  await post(frame, 'web_app_switch_inline_query', {query: 'while it waits'});
  await page.getByRole('button', {name: 'Minimize'}).click();
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as any).inlineQueries)).toEqual([]);
});

test('a Mini App under a popup takes the client nowhere', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await openQuestion(page);

  await post(frame, 'web_app_open_tg_link', {path_full: '/contact?text=hello'});
  await post(frame, 'web_app_request_fullscreen');
  await expect.poll(() => answers(frame, 'fullscreen_failed')).toEqual([{error: 'UNSUPPORTED'}]);
  expect(await openedLinks(page)).toEqual([]);
  expect(await isBrowserShown(page)).toBe(true);
});

test('a Mini App whose tab is put in the background is told it is not seen', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  const lastVisibility = async() => (await answers(frame, 'visibility_changed')).pop() ?? null;
  expect(await lastVisibility()).not.toEqual({is_visible: false});

  await page.evaluate(async() => {
    const {openInAppBrowser} = await window.e2eImport('/src/components/browser.tsx');
    openInAppBrowser({title: 'Second', icon: document.createElement('span'), dispose: () => {}, content: document.createElement('div')});
  });
  await expect.poll(lastVisibility).toEqual({is_visible: false});
});

const fullScreenClass = (page: Page) => page.evaluate(() => document.fullscreenElement?.className ?? null);
const appGoesFullScreen = async(page: Page, frame: Frame) => {
  await post(frame, 'web_app_request_fullscreen');
  await expect.poll(() => fullScreenClass(page)).toContain('web-app-body');
};
const appLeavesFullScreen = async(page: Page, frame: Frame) => {
  await post(frame, 'web_app_exit_fullscreen');
  await expect.poll(() => fullScreenClass(page)).toBeNull();
  // The browser can report that fullscreen ended before the page handles the change and moves its popups back.
  await expect.poll(() => page.evaluate(() => !document.querySelector('.web-app-body .popup'))).toBe(true);
};
const isMiniAppInert = (page: Page) => page.evaluate(() => !!document.querySelector('.web-app-body')!.closest('[inert]'));
const markFocused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement).dataset.hadFocus = '1');
const isFocusMarked = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement)?.dataset.hadFocus === '1');
const isFocusIn = (locator: Locator) => locator.evaluate((element) => element.contains(element.ownerDocument.activeElement));

// * the last: an engine of the supported ones that does not know the selector throws on it (Safari 14, Firefox 78)
for(const {a11y, noFocusVisible} of [{a11y: false}, {a11y: true}, {a11y: true, noFocusVisible: true}]) {
  const mode = (noFocusVisible ? ', in a browser that knows no :focus-visible' : '') + (a11y ? ' (keyboard layer)' : '');

  test(`a Mini App's popup stays over it once the app leaves full screen${mode}`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y});
    const frame = await openMiniApp(page);
    await appGoesFullScreen(page, frame);

    await openAppPopup(frame);
    const popup = page.locator('.popup-peer.active');
    await popup.waitFor();
    expect(await isMiniAppInert(page)).toBe(false);
    if(a11y) {
      await expect.poll(() => isFocusIn(popup)).toBe(true);
      await markFocused(page);
    }

    if(noFocusVisible) await page.evaluate(() => {
      const matches = Element.prototype.matches;
      Element.prototype.matches = function(this: Element, selector: string) {
        if(selector.includes(':focus-visible')) throw new SyntaxError(`'${selector}' is not a valid selector`);
        return matches.call(this, selector);
      } as typeof matches;
    });
    await appLeavesFullScreen(page, frame);
    await expect.poll(() => isMiniAppInert(page)).toBe(true);
    if(a11y) {
      expect(await isFocusMarked(page)).toBe(true);
    }
  });
}

test('a frame of the in-app browser going full screen under a popup leaves it and is not reached meanwhile', async({page}) => {
  await preparePopupSandbox(page, false);
  const frame = await openMiniApp(page);
  await openAppPopup(frame);
  await page.locator('.popup-peer.active').waitFor();
  await expect.poll(() => isMiniAppInert(page)).toBe(true);
  await page.evaluate(() => {
    const holder = document.querySelector('.web-app-body')!.closest('[inert]') as HTMLElement;
    const record = (window as any).inertRecord = [] as boolean[];
    new MutationObserver(() => record.push(holder.inert)).observe(holder, {attributes: true, attributeFilter: ['inert']});
    const entries = (window as any).fullScreenEntries = [] as string[];
    document.addEventListener('fullscreenchange', () => entries.push(document.fullscreenElement?.tagName ?? 'none'));
    const appFrame = document.querySelector('.web-app-body iframe')!;
    window.addEventListener('keydown', (e) => e.key === 'f' && appFrame.requestFullscreen(), true);
    (document.activeElement as HTMLElement)?.blur();
  });

  await page.keyboard.press('f');
  await expect.poll(() => page.evaluate(() => (window as any).fullScreenEntries)).toEqual(['IFRAME', 'none']);
  expect(await page.evaluate(() => (window as any).inertRecord)).not.toContain(false);
  expect(await isMiniAppInert(page)).toBe(true);
});

test('a popup of a Mini App opened in a popup keeps the focus once the app leaves full screen (keyboard layer)', async({page}) => {
  await preparePopupSandbox(page, false, {a11y: true});
  const frame = await openMiniApp(page, {forcePopup: true});
  await appGoesFullScreen(page, frame);

  await openAppPopup(frame);
  const popup = page.locator('.popup-peer.active');
  await popup.waitFor();
  await expect.poll(() => isFocusIn(popup)).toBe(true);
  await markFocused(page);

  await appLeavesFullScreen(page, frame);
  expect(await isFocusMarked(page)).toBe(true);
});

for(const fullScreen of [false, true]) {
  const how = fullScreen ? ', the app having left full screen under it' : '';

  test(`a popup a Mini App's button opens gives the focus back to the button once closed${how} (keyboard layer)`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    const frame = await openMiniApp(page);
    await post(frame, 'web_app_setup_main_button', {is_visible: true, is_active: true, text: 'Go'});
    const button = page.locator('.web-app-button.is-visible');
    await button.waitFor();
    if(fullScreen) {
      await appGoesFullScreen(page, frame);
    }

    await button.focus();
    await expect(button).toBeFocused();
    await openAppPopup(frame);
    const popup = page.locator('.popup-peer.active');
    await popup.waitFor();
    await expect.poll(() => isFocusIn(popup)).toBe(true);
    if(fullScreen) {
      await appLeavesFullScreen(page, frame);
    }

    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await expect(button).toBeFocused();
  });
}

test('a Mini App leaving full screen as its popup closes keeps the focus on its button (keyboard layer)', async({page}) => {
  await preparePopupSandbox(page, false, {a11y: true});
  const frame = await openMiniApp(page);
  await post(frame, 'web_app_setup_main_button', {is_visible: true, is_active: true, text: 'Go'});
  const button = page.locator('.web-app-button.is-visible');
  await button.waitFor();
  await appGoesFullScreen(page, frame);
  await frame.evaluate(() => addEventListener('message', (e) => {
    if(JSON.parse(e.data).eventType === 'popup_closed') (window as any).post('web_app_exit_fullscreen');
  }));

  await button.focus();
  await expect(button).toBeFocused();
  await openAppPopup(frame);
  const popup = page.locator('.popup-peer.active');
  await popup.waitFor();
  await expect.poll(() => isFocusIn(popup)).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(() => fullScreenClass(page)).toBeNull();
  await expect(popup).toHaveCount(0);
  await expect.poll(() => isMiniAppInert(page)).toBe(false);
  await expect(button).toBeFocused();
});

for(const animations of [true, false]) test(`the next popup a Mini App opens as its popup closes gives the focus back to the button the first was opened from${animations ? '' : ', animations off'} (keyboard layer)`, async({page}) => {
  await preparePopupSandbox(page, false, {a11y: true});
  if(!animations) await turnAnimationsOff(page);
  const frame = await openMiniApp(page);
  await post(frame, 'web_app_setup_main_button', {is_visible: true, is_active: true, text: 'Go'});
  const button = page.locator('.web-app-button.is-visible');
  await button.waitFor();
  await frame.evaluate(() => addEventListener('message', (e) => {
    if(JSON.parse(e.data).eventType === 'popup_closed' && !(window as any).askedAgain) {
      (window as any).askedAgain = true;
      (window as any).post('web_app_open_popup', {message: 'One more', buttons: [{type: 'close', id: 'close'}]});
    }
  }));

  await button.focus();
  await expect(button).toBeFocused();
  await openAppPopup(frame);
  const popup = page.locator('.popup-peer.active');
  await expect(popup).toContainText('Words of the app');
  await expect.poll(() => isFocusIn(popup)).toBe(true);
  await page.keyboard.press('Escape');

  await expect(popup).toContainText('One more');
  await expect.poll(() => isFocusIn(popup)).toBe(true);
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await expect(popup).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('a dialog gives the focus back to its opener once nothing keeps the opener out of reach, in whatever window it is then (keyboard layer)', async({page}) => {
  await preparePopupSandbox(page, false, {a11y: true});
  const focusedInOtherWindow = await page.evaluate(async() => {
    const {default: createFocusTrap} = await window.e2eImport('/src/helpers/dom/focusTrap.ts');
    const otherWindow = document.createElement('iframe');
    document.body.append(otherWindow);
    const holder = document.createElement('div');
    const opener = document.createElement('button');
    opener.textContent = 'Opener';
    holder.append(opener);
    const dialog = document.createElement('div');
    dialog.append(Object.assign(document.createElement('button'), {textContent: 'OK'}));
    document.body.append(holder, dialog);

    opener.focus();
    const trap = createFocusTrap(dialog);
    trap.activate(opener);
    holder.inert = true;
    trap.deactivate();
    dialog.remove();
    otherWindow.contentDocument!.body.append(holder);
    await new Promise((resolve) => setTimeout(resolve, 250));
    holder.inert = false;
    await new Promise((resolve) => setTimeout(resolve, 100));
    return otherWindow.contentDocument!.activeElement === opener;
  });
  expect(focusedInOtherWindow).toBe(true);
});
