import type {Page} from '@playwright/test';
import {expect} from '@playwright/test';
import {closeStory, takeStoryPart} from '../popupSandbox.helpers';
import {test} from '../workerContext';
import {finishRun} from './output';
import {walkSandbox} from './sandbox';
import {collectToastScreens, type ToastArg, type ToastScreen, type ToastText} from './toastCatalog';

const SHOWN_TIMEOUT = 10_000;
const SCREEN_DEADLINE = 60_000;
// long enough to outlast the scan and the picture: a toast hides itself after 3 s otherwise
const TOAST_DURATION = 600_000;
const PARTS = Number(process.env.LANGSHOTS_PARTS) || 4;
// LANGSHOTS_TOASTS=a,b narrows the walk to those items
const ONLY = process.env.LANGSHOTS_TOASTS?.split(',');

const {screens: ALL_SCREENS, missing} = collectToastScreens();

test.afterAll(() => {
  finishRun();
});

/** Shows the screen with the app's own toast and confirmation functions; resolves to the selector of what it showed */
function show(page: Page, screen: ToastScreen, duration: number) {
  return page.evaluate(async({screen, duration}) => {
    const [{i18n}, {toast, toastNew, makeUndoToastContent}, {default: confirmationPopup}, {default: anchorCallback}] = await Promise.all([
      window.e2eImport('/src/lib/langPack.ts'),
      window.e2eImport('/src/components/toast.ts'),
      window.e2eImport('/src/components/confirmationPopup.ts'),
      window.e2eImport('/src/helpers/dom/anchorCallback.ts')
    ]);
    const noop = () => {};
    const arg = (value: ToastArg): unknown => typeof(value) !== 'object' ? value : 'link' in value ? anchorCallback(noop) : i18n(value.text.key, value.text.args?.map(arg));
    const args = (text: ToastText) => text.args?.map(arg);

    if(screen.kind === 'toast') {
      const {title, text, undo, action} = screen;
      if(!title && !undo && !action) {
        toastNew({langPackKey: text.key, langPackArguments: args(text), duration});
        return '.toast.is-visible';
      }

      const label = i18n(text.key, args(text));
      let content: Node = label;
      if(title) {
        const fragment = document.createDocumentFragment();
        const strong = document.createElement('strong');
        strong.append(i18n(title.key, args(title)));
        fragment.append(strong, document.createElement('br'), label);
        content = fragment;
      } else if(undo) {
        content = makeUndoToastContent(label, noop);
      } else {
        const link = anchorCallback(noop);
        link.append(i18n(action!.key, args(action!)));
        content = document.createElement('span');
        (content as HTMLElement).append(label, ' ', link);
      }
      toast(content, undefined, duration);
      return '.toast.is-visible';
    }

    if(screen.kind === 'chatToast') {
      const {default: showTooltip} = await window.e2eImport('/src/components/tooltip.tsx');
      const host = document.createElement('div');
      host.className = 'chat active';
      Object.assign(host.style, {
        position: 'fixed',
        top: '0',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(100vw, 860px)',
        height: '200px',
        zIndex: '1000',
        pointerEvents: 'none',
        '--chat-padding-top': '16px'
      });
      document.body.append(host);
      const titleEl = screen.title && i18n(screen.title.key, args(screen.title));
      titleEl?.classList.add('text-bold');
      const textEl = i18n(screen.text.key, args(screen.text));
      const {close} = showTooltip({
        element: host,
        container: host,
        mountOn: host,
        relative: true,
        vertical: 'top',
        class: 'chat-toast chat-toast--slide',
        icon: screen.icon,
        textElement: titleEl ?? textEl,
        subtitleElement: titleEl && textEl
      });
      (window as any).__langShotsToastCleanup = () => {
        close();
        host.remove();
      };
      return '.chat-toast.is-visible';
    }

    if(screen.kind === 'dropZone') {
      const {default: ChatDragAndDrop} = await window.e2eImport('/src/components/chat/dragAndDrop.ts');
      const host = document.createElement('div');
      host.dataset.langshotsDropZone = '';
      Object.assign(host.style, {
        position: 'fixed',
        inset: '16px',
        maxWidth: '640px',
        margin: '0 auto',
        zIndex: '1000'
      });
      const dropsContainer = document.createElement('div');
      dropsContainer.className = 'drops-container is-visible';
      host.append(dropsContainer);
      document.body.append(host);
      const drops = screen.drops.map((drop) => new ChatDragAndDrop(dropsContainer, {
        icon: drop.icon,
        header: drop.header.key as any,
        headerArgs: args(drop.header),
        subtitle: drop.subtitle?.key as any,
        onDrop: noop
      }));
      drops.forEach((drop) => drop.setPath());
      (window as any).__langShotsToastCleanup = () => {
        drops.forEach((drop) => drop.destroy());
        host.remove();
      };
      return '[data-langshots-drop-zone] .drops-container.is-visible';
    }

    if(screen.kind === 'dateMenu') {
      const [{ButtonMenuSync}, {formatDate}, {default: contextMenuController}] = await Promise.all([
        window.e2eImport('/src/components/buttonMenu.ts'),
        window.e2eImport('/src/helpers/date.ts'),
        window.e2eImport('/src/helpers/contextMenuController.ts')
      ]);
      const dateElement = formatDate(new Date(1717200000 * 1000), {withTime: true});
      const menu = ButtonMenuSync({
        buttons: [{
          icon: 'calendar',
          regularText: dateElement,
          onClick: noop
        }, {
          icon: 'copy',
          text: 'FormattedDate.CopyDate',
          onClick: noop
        }, {
          icon: 'scheduled',
          text: 'Chat.Send.SetReminder',
          onClick: noop
        }]
      });
      menu.classList.add('contextmenu');
      Object.assign(menu.style, {position: 'fixed', top: '48px', left: '48px'});
      document.body.append(menu);
      contextMenuController.openBtnMenu(menu);
      (window as any).__langShotsToastCleanup = () => {
        contextMenuController.close();
        menu.remove();
      };
      return '.btn-menu.active';
    }

    if(screen.kind === 'peerStatus') {
      const [
        {hotReloadGuard},
        {default: rootScope},
        {getMockManagers},
        {mockContext},
        {CONTACT_USER_ID, PREMIUM_USER_ID, BOT_USER_ID, SELF_USER_ID, MEGAGROUP_PEER_ID},
        {default: wrapPeerTitle}
      ] = await Promise.all([
        window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
        window.e2eImport('/src/lib/rootScope.ts'),
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/context.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
        window.e2eImport('/src/components/wrappers/peerTitle.tsx')
      ]);
      const appImManager = hotReloadGuard.appImManager;
      const previousManagers = appImManager.managers;
      appImManager.managers = rootScope.managers;
      const controller = getMockManagers();
      const host = document.createElement('div');
      host.dataset.langshotsPeerStatus = '';
      Object.assign(host.style, {
        position: 'fixed',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'min(calc(100vw - 24px), 420px)',
        display: 'flex',
        flexDirection: 'column',
        gap: '6px',
        background: 'var(--surface-color)',
        padding: '10px 14px',
        borderRadius: '12px',
        boxShadow: '0 2px 12px rgba(0, 0, 0, .15)',
        zIndex: '1000'
      });
      document.body.append(host);

      const addRow = async(peerId: PeerId, content: HTMLElement) => {
        const row = document.createElement('div');
        row.className = 'chat-info';
        Object.assign(row.style, {display: 'flex', alignItems: 'center', minHeight: '42px', overflow: 'hidden'});
        const person = document.createElement('div');
        person.className = 'person';
        Object.assign(person.style, {minWidth: '0', flex: '1'});
        const contentWrap = document.createElement('div');
        contentWrap.className = 'content';
        const top = document.createElement('div');
        top.className = 'top';
        const title = await wrapPeerTitle({peerId});
        title.classList.add('user-title');
        top.append(title);
        const bottom = document.createElement('div');
        bottom.className = 'bottom';
        const info = document.createElement('div');
        info.className = 'info';
        if(content) info.append(content);
        bottom.append(info);
        contentWrap.append(top, bottom);
        person.append(contentWrap);
        row.append(person);
        host.append(row);
      };

      const revertList: Array<() => void> = [];
      try {
        if(screen.mode === 'onlineCount') {
          const peerId = MEGAGROUP_PEER_ID;
          revertList.push(controller.override({
            appProfileManager: {
              getPeerTypings: () => [] as any[],
              getOnlines: () => 5,
              getChatFull: () => ({_: 'channelFull', pFlags: {}, id: peerId.toChatId(), participants_count: 42, about: ''})
            }
          }));
          const statusEl = document.createElement('span');
          await addRow(peerId, statusEl);
          const apply = await appImManager.setPeerStatus({
            peerId,
            element: statusEl,
            needClear: true,
            useWhitespace: false,
            middleware: () => true,
            noTyping: true
          });
          await apply?.();
        } else {
          const baseActions: any[] = [
            {_: 'sendMessageTypingAction'},
            {_: 'sendMessageUploadDocumentAction', progress: 50},
            {_: 'sendMessageUploadPhotoAction', progress: 50},
            {_: 'sendMessageUploadVideoAction', progress: 50},
            {_: 'sendMessageRecordVideoAction'},
            {_: 'sendMessageRecordAudioAction'},
            {_: 'sendMessageGamePlayAction'},
            {_: 'sendMessageChooseStickerAction'}
          ];
          const extraActions: any[] = [
            {_: 'sendMessageEmojiInteractionSeen', emoticon: '🎉'},
            {_: 'sendMessageChooseContactAction'},
            {_: 'sendMessageGeoLocationAction'}
          ];
          const actions = screen.mode === 'typingUser' || screen.mode === 'typingChat' ? [...baseActions, ...extraActions] : baseActions;
          const peerId = screen.mode === 'typingUser' ? mockContext.peer('private') : MEGAGROUP_PEER_ID;
          const users = screen.mode === 'typingPair' ? [CONTACT_USER_ID, PREMIUM_USER_ID] :
            screen.mode === 'typingMulti' ? [CONTACT_USER_ID, PREMIUM_USER_ID, BOT_USER_ID, SELF_USER_ID] :
            [CONTACT_USER_ID];

          let currentTypings: any[] = [];
          revertList.push(controller.override({
            appProfileManager: {
              getPeerTypings: () => currentTypings
            }
          }));

          for(const action of actions) {
            currentTypings = users.map((userId) => ({userId, action}));
            const typingEl = await appImManager.getPeerTyping(peerId);
            if(typingEl) await addRow(peerId, typingEl);
          }
        }
      } finally {
        revertList.forEach((revert) => revert());
        appImManager.managers = previousManagers;
      }

      (window as any).__langShotsToastCleanup = () => host.remove();
      return '[data-langshots-peer-status]';
    }

    const {title, description, buttons, buttonIsCancel, cancelButton, checkboxes, peer} = screen;
    const {mockContext} = peer ? await window.e2eImport('/src/components/popupSandbox/context.ts') : {mockContext: undefined};
    const [button, ...rest] = buttons.map((text) => ({langKey: text.key, langArgs: args(text), isCancel: text.isCancel ?? buttonIsCancel}));
    confirmationPopup({
      ...(peer ? {peerId: mockContext.peer('private')} : {}),
      ...(typeof(title) === 'string' ? {title} : title ? {titleLangKey: title.key, titleLangArgs: args(title)} : {}),
      ...(description ? {descriptionLangKey: description.key, descriptionLangArgs: args(description)} : {}),
      button,
      ...(rest.length ? {buttons: [button, ...rest]} : {}),
      ...(cancelButton ? {cancelButton: {langKey: cancelButton.key, langArgs: args(cancelButton)}} : {}),
      ...(checkboxes ? {checkboxes: checkboxes.map((text) => ({text: text.key, textArgs: args(text), checked: true}))} : {})
    }).catch(noop);
    return '.popup.active';
  }, {screen, duration});
}

async function hide(page: Page, screen: ToastScreen) {
  if(screen.kind === 'confirm') {
    return closeStory(page, {}, {timeout: 10_000});
  }

  if(screen.kind === 'toast') {
    await page.evaluate(async() => (await window.e2eImport('/src/components/toast.ts')).hideToast());
    await page.waitForFunction(() => !document.querySelector('.toast'), null, {timeout: 5_000});
    return true;
  }

  await page.evaluate(() => {
    (window as any).__langShotsToastCleanup?.();
    delete (window as any).__langShotsToastCleanup;
  });
  return true;
}

for(let part = 0; part < PARTS; ++part) test(`toasts and confirmations (part ${part + 1}/${PARTS})`, async({page}, testInfo) => {
  expect(missing, 'keys of the hand-written toasts that lang.ts no longer has').toEqual([]);
  await walkSandbox(page, testInfo.project.name, {
    surface: 'toast',
    deadline: SCREEN_DEADLINE,
    screens: () => takeStoryPart(ONLY ? ALL_SCREENS.filter(({item}) => ONLY.includes(item)) : ALL_SCREENS, part, PARTS),
    item: (screen) => screen.item,
    show: async(page, screen) => {
      const selector = await show(page, screen, TOAST_DURATION);
      await page.waitForSelector(selector, {timeout: SHOWN_TIMEOUT});
      return screen.kind === 'toast' ? '.toasts-container' : selector;
    },
    hide
  });
});
