import {devices, expect, test, type Page, type TestInfo} from '@playwright/test';
import {bootApp, walkScreens} from './app';
import {
  CHAT_SCREENS,
  EXPIRED_STORY_ID,
  FAKE_COMMUNITY_ID,
  FAKE_JPEG_BYTES,
  FAKE_MONOFORUM_CHANNEL_ID,
  FAKE_NON_CONTACT_USER_ID,
  LIVE_STORY_ID,
  type ChatContext,
  type ChatScreen,
  type ChatScreenAction,
  type Draft,
  type Scene
} from './chatMessages';
import {finishRun, startRun} from './output';

/*
 * Service messages and message bubbles of every kind, on a signed-in preview of a test-DC account. The messages are
 * made up and handed to the open chat of this tab only, the way the worker hands it a new message: nothing is sent,
 * and a reload has none of them.
 */

// LANGSHOTS_CHAT=a,b narrows the walk to those screens
const ONLY = process.env.LANGSHOTS_CHAT?.split(',');
// Above any real message: private chats and basic groups share one id space for the account, channels have their own
const FAKE_ID_BASE = 0x7f000000;
const BUBBLES = '#column-center .chat.active .bubbles';

/** Runs in the page */
const PAGE_HELPERS = () => {
  const {appImport} = window.__langShotsApp!;
  const load = async() => {
    const [{hotReloadGuard, hotReloadGuardReady}, {default: rootScope}, {default: apiManagerProxy}, {seedMirror}] = await Promise.all([
      appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
      appImport('/src/lib/rootScope.ts'),
      appImport('/src/lib/apiManagerProxy.ts'),
      appImport('/src/components/popupSandbox/bootstrapState.ts')
    ]);
    await hotReloadGuardReady();
    return {appImManager: hotReloadGuard.appImManager, rootScope, apiManagerProxy, seedMirror};
  };

  let shown: {peerId: PeerId, mids: number[]} | undefined;
  let lastStubCfg: any;
  const pollRestrictions = new Map<string, string>();
  const cleanups: Array<() => void | Promise<void>> = [];
  const restoreLookups = async() => {
    window.__langShotsApp!.unstubManagers();
    await (window as any).__langShotsChat.stubLookups(lastStubCfg);
  };

  const toUint8Arrays = (value: any): any => {
    // Playwright also passes through real typed arrays. Walking them copies enumerable polyfill methods into the RPC.
    if(!value || typeof value !== 'object' || ArrayBuffer.isView(value)) return value;
    if(Array.isArray(value)) return value.map(toUint8Arrays);
    const out: any = {};
    for(const key of Object.keys(value)) {
      const v = value[key];
      if((key === 'bytes' || key === 'payload') && Array.isArray(v)) {
        out[key] = new Uint8Array(v);
      } else {
        out[key] = toUint8Arrays(v);
      }
    }
    return out;
  };

  (window as any).__langShotsChat = {
    async context(): Promise<Partial<ChatContext>> {
      const {rootScope} = await load();
      const managers = rootScope.managers;
      const myId = rootScope.myId;
      const out: Partial<ChatContext> = {myId, now: Math.floor(Date.now() / 1000)};
      const dialogs = await managers.dialogsStorage.getCachedDialogs();
      for(const {peerId} of dialogs) {
        const peer = await managers.appPeersManager.getPeer(peerId);
        const flags = peer?.pFlags || {};
        if(peer._ === 'user') {
          if(peerId === myId || peerId === 777000) continue;
          if(flags.bot) out.bot ??= peerId;
          else if(!out.user) out.user = peerId;
          else out.user2 ??= peerId;
        } else if(peer._ === 'chat' && flags.creator) {
          out.basic ??= peerId;
        } else if(peer._ === 'channel' && flags.creator && !flags.monoforum) {
          if(flags.megagroup && !flags.forum) out.group ??= peerId;
          else if(flags.broadcast) out.channel ??= peerId;
        }
      }

      out.group ??= -await window.__langShotsApp!.ownChat('group') || undefined;
      out.channel ??= -await window.__langShotsApp!.ownChat('channel') || undefined;

      const gifts = await managers.appGiftsManager.getStarGiftOptions().catch((): any[] => []);
      const gift = gifts.find((gift: any) => gift.raw?._ === 'starGift');
      out.gift = gift?.raw;
      out.sticker = gift?.sticker;
      return out;
    },

    /**
     * The worker knows none of the made-up messages: what the chat asks it about one (the message a service message
     * refers to) is answered from this tab's mirror, and nothing is fetched or sent for them: no reactions polled, no
     * call invitation they hold declined as expired.
     */
    async stubLookups(cfg: {
      communityId: number,
      nonContactUserId: number,
      monoforumChannelId: number,
      expiredStoryId: number,
      liveStoryId: number,
      jpegBytes: number[]
    }) {
      lastStubCfg = cfg;
      const {apiManagerProxy, seedMirror} = await load();
      const toolbox = window.__langShotsApp;

      const fakeCommunity = {_: 'community', id: cfg.communityId, title: 'Hiking Community', pFlags: {}};
      const fakeNonContact = {_: 'user', id: cfg.nonContactUserId, first_name: 'Clara', last_name: 'Novak', phone: '99966123458', pFlags: {}};
      const fakeMonoforum = {_: 'channel', id: cfg.monoforumChannelId, title: 'Direct Messages', pFlags: {monoforum: true}};
      seedMirror('peers', '' + (-cfg.communityId), fakeCommunity);
      seedMirror('peers', '' + (-cfg.monoforumChannelId), fakeMonoforum);
      seedMirror('peers', '' + cfg.nonContactUserId, fakeNonContact);

      const storyPhoto = {
        _: 'photo',
        pFlags: {},
        id: '900099',
        access_hash: '0',
        file_reference: new Uint8Array(0),
        date: 0,
        sizes: [{_: 'photoCachedSize', type: 'm', w: 240, h: 420, bytes: new Uint8Array(cfg.jpegBytes)}],
        dc_id: 2
      };

      await toolbox!.stubMessageLookups();
      await toolbox!.stubManager('appCallsManager', 'declineConferenceCallInvite', (): undefined => undefined);
      await toolbox!.stubManager('appChatsManager', 'getChat', (id: ChatId) => {
        if(id === cfg.communityId) return fakeCommunity;
        if(id === cfg.monoforumChannelId) return fakeMonoforum;
        return apiManagerProxy.getChat(id);
      });
      await toolbox!.stubManager('appUsersManager', 'isContact', (id: UserId) => {
        if(id === cfg.nonContactUserId) return false;
        return !!(apiManagerProxy.getUser(id) as any)?.pFlags?.contact;
      });
      await toolbox!.stubManager('appStoriesManager', 'getStoryById', (_peerId: PeerId, storyId: number) => {
        if(storyId === cfg.expiredStoryId) return undefined;
        if(storyId === cfg.liveStoryId) {
          const now = Math.floor(Date.now() / 1000);
          return {
            _: 'storyItem',
            id: storyId,
            date: now - 3600,
            expire_date: now + 82800,
            pFlags: {},
            media: {_: 'messageMediaPhoto', pFlags: {}, photo: storyPhoto}
          };
        }
        return undefined;
      }, {cached: true});
      await toolbox!.stubManager('appPollsManager', 'getPollVoteRestriction', (pollId: string) => {
        const restriction = pollRestrictions.get(pollId);
        return restriction ? {restriction, updatedAt: Date.now()} : undefined;
      });
    },

    async beforeShow(action: ChatScreenAction, messages: any[]) {
      if(action.kind === 'pollRestricted') {
        const pollId = messages[0]?.media?.poll?.id;
        if(pollId) {
          pollRestrictions.set(pollId, action.restriction);
          cleanups.push(() => { pollRestrictions.delete(pollId); });
        }
      } else if(action.kind === 'transcribeErrors') {
        // Voice messages preload immediately, before the tab receives the transcript.
        await window.__langShotsApp!.stubManager('apiFileManager', 'downloadMediaURL', () => '/src/tests/fixtures/audio/tagged.ogg');
        cleanups.push(restoreLookups);
      } else if(action.kind === 'a11yMedia') {
        const {default: Modes} = await appImport('/src/config/modes.ts');
        const prev = Modes.a11y;
        Modes.a11y = true;
        cleanups.push(() => { Modes.a11y = prev; });
      }
    },

    async afterShow(action: ChatScreenAction, peerId: PeerId, messages: any[], ctx: Partial<ChatContext>) {
      const {appImManager, rootScope, apiManagerProxy} = await load();
      const chat = appImManager.chat;
      const toolbox = window.__langShotsApp;
      const getBubble = (idx: number) => chat.bubbles.getBubble(chat.peerId + '_' + messages[idx].mid) as HTMLElement;
      const waitForSelector = async(selector: string, root: ParentNode = document, timeout = 8000) => {
        const deadline = Date.now() + timeout;
        while(Date.now() < deadline) {
          const el = root.querySelector(selector) as HTMLElement;
          if(el) return el;
          await toolbox!.sleep(150);
        }
        throw new Error(`no ${selector} in ${timeout / 1000} s`);
      };
      // * what is not there to be pressed means another screen than the one asked for
      const press = (selector: string, root: ParentNode | null | undefined) => {
        const el = root?.querySelector<HTMLElement>(selector);
        if(!el) throw new Error(`no ${selector} to press`);
        el.click();
      };
      // * on a phone the open chat stands over it
      const showLeftColumn = () => {
        if(innerWidth >= 600) return;
        appImManager.selectTab(0, false);
        cleanups.push(() => appImManager.selectTab(1, false));
      };
      const fireContextMenu = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          buttons: 2,
          clientX: r.left + r.width / 2,
          clientY: r.top + r.height / 2
        }));
      };

      if(action.kind === 'transcribeErrors') {
        for(const item of action.items) {
          const message = messages[item.index];
          rootScope.dispatchEventSingle('message_transcribed', {
            peerId: message.peerId,
            mid: message.mid,
            text: '',
            pending: false,
            source: item.cloud ? undefined : {documentId: message.media.document.id},
            failure: item.failure
          });
        }
        await toolbox!.sleep(300);
      } else if(action.kind === 'pollExtra') {
        const selectBubble = getBubble(action.selectIndex);
        press('[role="checkbox"]', selectBubble);
        press('.btn-icon', getBubble(action.quizIndex));
        await toolbox!.sleep(400);
      } else if(action.kind === 'pollRestricted') {
        press('[role="radio"], [role="checkbox"]', getBubble(0));
        await toolbox!.sleep(400);
      } else if(action.kind === 'summarize') {
        if(action.mode === 'ok') {
          await toolbox!.stubManager('appTranslationsManager', 'summarizeText', () => ({
            _: 'textWithEntities',
            text: 'Key points: schedule confirmed, venue open at 9:00, registration closes Friday.',
            entities: []
          }));
        } else {
          await toolbox!.stubManager('appTranslationsManager', 'summarizeText', () => Promise.reject({type: 'SUMMARY_FLOOD_PREMIUM'}));
        }
        cleanups.push(restoreLookups);
        const {simulateClickEvent} = await appImport('/src/helpers/dom/clickEvent.ts');
        simulateClickEvent(await waitForSelector('.bubble-beside-button.summarize', getBubble(0)));
        await toolbox!.sleep(500);
      } else if(action.kind === 'factcheckTooltip') {
        press('.webpage-name-tip', getBubble(0));
        await toolbox!.sleep(300);
      } else if(action.kind === 'diceTooltip') {
        if(!action.canSend) {
          const origCanSend = chat.canSend.bind(chat);
          chat.canSend = () => Promise.resolve(false);
          cleanups.push(() => { chat.canSend = origCanSend; });
        }
        press('.attachment', getBubble(0));
        await toolbox!.sleep(300);
      } else if(action.kind === 'widgetNetworkTooltip') {
        press('.time-widget-network', getBubble(0));
        await toolbox!.sleep(300);
      } else if(action.kind === 'sponsored') {
        const bubbles = chat.bubbles as any;
        const makeSponsored = (idx: number, recommended: boolean) => ({
          _: 'sponsoredMessage',
          pFlags: {can_report: true, ...(recommended ? {recommended: true} : {})},
          random_id: new Uint8Array([1, 2, 3, idx]),
          url: 'https://t.me/telegram',
          title: recommended ? 'Recommended Channel' : 'Telegram Channel',
          message: recommended ? 'Discover curated updates and helpful tips.' : 'Learn more about new features.',
          button_text: 'Open Channel',
          entities: [] as any[]
        });
        const middleware = bubbles.getMiddleware();
        const msgs = [
          await bubbles.generateSponsoredMessage(makeSponsored(1, false), 0, middleware),
          await bubbles.generateSponsoredMessage(makeSponsored(2, true), 1, middleware)
        ];
        for(const msg of msgs) {
          await bubbles.processLocalMessageRender(msg, false);
          bubbles.updatePlaceholderPosition?.();
        }
        await toolbox!.sleep(500);
        const scrollable = chat.bubbles.scrollable.container as HTMLElement;
        scrollable.scrollTop = scrollable.scrollHeight;
        cleanups.push(() => {
          bubbles.dropSponsoredMessages();
          bubbles.sponsoredMessagesLoaded = false;
        });
      } else if(action.kind === 'suggestedPostPopup') {
        if(action.mode === 'reject') {
          const {default: showSuggestedPostRejectPopup} = await appImport('/src/components/chat/bubbleParts/suggestedPostRejectPopup/index.tsx');
          showSuggestedPostRejectPopup({peerId, messageId: messages[0].mid});
        } else {
          const [{default: showSuggestedPostAcceptWithTimePopup}, {default: SolidJSHotReloadGuardProvider}] = await Promise.all([
            appImport('/src/components/chat/bubbleParts/suggestedPostAcceptWithTimePopup/index.tsx'),
            appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx')
          ]);
          showSuggestedPostAcceptWithTimePopup({
            peerId,
            message: apiManagerProxy.getMessageByPeer(peerId, messages[0].mid),
            offeredStars: 100,
            HotReloadGuard: SolidJSHotReloadGuardProvider
          });
        }
        await toolbox!.sleep(400);
      } else if(action.kind === 'calendarClear') {
        press('.bubble.is-date:not(.is-sticky):not(.is-fake) .bubble-content', chat.bubbles.chatInner);
        (await waitForSelector('.popup .date-picker-multiselect')).click();
        await toolbox!.sleep(300);
      } else if(action.kind === 'a11yMedia') {
        const skipLink = document.getElementById('skip-to-content');
        if(skipLink && skipLink.hidden) {
          const {attachSkipToContent} = await appImport('/src/helpers/dom/appLandmarks.ts');
          const detach = attachSkipToContent(skipLink, appImManager.columnEl);
          skipLink.focus();
          cleanups.push(() => {
            detach();
            skipLink.replaceChildren();
            skipLink.hidden = true;
          });
        }
      } else if(action.kind === 'welcomePreview') {
        const {ChatType} = await appImport('/src/components/chat/chatType.ts');
        const origType = chat.type;
        const group = getBubble(0).closest('.bubbles-date-group');
        try {
          chat.type = ChatType.Welcome;
          // Both the sticky header and its stand-in for a short history belong to the same date group.
          for(const date of group!.querySelectorAll(':scope > .is-date')) {
            const preview = chat.bubbles.createDateBubble(messages[0].date);
            preview.classList.toggle('is-fake', date.classList.contains('is-fake'));
            date.replaceWith(preview);
            cleanups.push(() => preview.replaceWith(date));
          }
        } finally {
          chat.type = origType;
        }
      } else if(action.kind === 'placeholder') {
        const bubbles = chat.bubbles as any;
        const wasEmpty = bubbles.container.classList.contains('no-messages');
        const injected: HTMLElement[] = [];
        cleanups.push(restoreLookups);
        cleanups.push(() => {
          injected.forEach((el) => el.remove());
          bubbles.container.classList.toggle('no-messages', wasEmpty);
          if(bubbles.emptyPlaceholderBubble && !bubbles.emptyPlaceholderBubble.isConnected) {
            bubbles.emptyPlaceholderBubble = undefined;
          }
        });
        const makeServiceBubble = () => {
          const bubble = document.createElement('div');
          bubble.className = 'bubble service is-group-first is-group-last';
          const wrapper = document.createElement('div');
          wrapper.className = 'bubble-content-wrapper';
          const content = document.createElement('div');
          content.className = 'bubble-content';
          const service = document.createElement('div');
          service.className = 'service-msg';
          content.append(service);
          wrapper.append(content);
          bubble.append(wrapper);
          injected.push(bubble);
          return {bubble, service};
        };
        const renderOne = async(type: string) => {
          const {bubble, service} = makeServiceBubble();
          bubble.classList.add('bubble-first');
          const elements: (Node | string)[] = [];
          await bubbles.renderEmptyPlaceholder(type, bubble, {peerId, mid: -1}, elements);
          service.prepend(...elements);
          bubbles.container.append(bubble);
        };

        // * the chat hides its placeholder while it has messages. By a style: messages that come later bring new groups
        if(action.type !== 'botforum') {
          const style = document.createElement('style');
          style.textContent = `.bubbles-inner > .bubbles-date-group {display: none !important}
            .empty-bubble-placeholder .bubble-content-wrapper {opacity: 1 !important; transform: none !important}`;
          document.head.append(style);
          injected.push(style);
          bubbles.container.classList.add('no-messages');
        }

        if(action.type === 'saved') {
          await renderOne('saved');
        } else if(action.type === 'noScheduledMessages') {
          await renderOne('noScheduledMessages');
        } else if(action.type === 'welcome') {
          await renderOne('welcomeMessages');
        } else if(action.type === 'sensitiveChannel' || action.type === 'restrictedChannel' || action.type === 'restrictedUser') {
          await toolbox!.stubManager('appPeersManager', 'getPeerRestrictions', () => action.type === 'sensitiveChannel' ?
            [{_: 'restrictionReason', platform: 'all', reason: 'sensitive', text: ''}] : []);
          await renderOne('restricted');
        } else if(action.type === 'businessIntro' || action.type === 'businessIntroSticker') {
          const intro = action.type === 'businessIntro' ?
            {_: 'businessIntro', title: 'Welcome to our studio!', description: 'Send a message to book an appointment.', sticker: ctx.sticker} :
            {_: 'businessIntro', sticker: ctx.sticker};
          await toolbox!.stubManager('appStickersManager', 'getGreetingSticker', () => ctx.sticker);
          await toolbox!.stubManager('appProfileManager', 'getProfile', () => ({_: 'userFull', id: peerId, pFlags: {}, business_intro: intro}));
          await renderOne('greeting');
        } else if(action.type === 'premiumRequired') {
          await renderOne('premiumRequired');
        } else if(action.type === 'paidMessages' || action.type === 'directMessages' || action.type === 'paidDirectMessages') {
          await toolbox!.stubManager('appPeersManager', 'getStarsAmount', () => action.type === 'directMessages' ? 0 : 50);
          await renderOne(action.type === 'paidMessages' ? 'paidMessages' : 'directChannelMessages');
        } else if(action.type === 'topic') {
          const {GENERAL_TOPIC_ID} = await appImport('/src/lib/appManagers/constants.ts');
          await toolbox!.stubManager('dialogsStorage', 'getForumTopic', () => ({_: 'forumTopic', id: GENERAL_TOPIC_ID, title: 'General', icon_color: 0x6FB9F0, pFlags: {}}));
          // * the chat is of a group, not of its topic: it is one for as long as the placeholder is made
          const {threadId} = chat;
          chat.threadId = GENERAL_TOPIC_ID;
          await renderOne('topic').finally(() => chat.threadId = threadId);
        } else if(action.type === 'adminLogs') {
          const origFilters = bubbles.committedLogsFilters;
          bubbles.committedLogsFilters = {flags: {}};
          await renderOne('logs');
          bubbles.committedLogsFilters = origFilters;
        } else if(action.type === 'botInfo') {
          const msg = await bubbles.generateLocalFirstMessage(false, (m: any) => {
            m.message = 'This bot helps you manage reminders, polls, and daily summaries.';
          });
          await bubbles.processLocalMessageRender(msg, false);
          bubbles.updatePlaceholderPosition?.();
          if(bubbles.emptyPlaceholderBubble) {
            injected.push(bubbles.emptyPlaceholderBubble);
            bubbles.emptyPlaceholderBubble = undefined;
          }
        } else if(action.type === 'botforum') {
          const [{default: BotforumNewTopic}, {default: ContinueLastTopicReplyMarkupContent}, {default: SolidJSHotReloadGuardProvider}] = await Promise.all([
            appImport('/src/components/chat/bubbleParts/botforumNewTopic.tsx'),
            appImport('/src/components/chat/bubbleParts/continueLastTopicReplyMarkup/content.tsx'),
            appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx')
          ]);
          const bubble = getBubble(0);
          const contentWrapper = bubble?.querySelector('.bubble-content-wrapper');
          if(contentWrapper) {
            const cont = new ContinueLastTopicReplyMarkupContent();
            cont.HotReloadGuard = SolidJSHotReloadGuardProvider;
            cont.feedProps({message: messages[0], chat, bubble, visible: true});
            contentWrapper.append(cont);
            injected.push(cont);
          }
          const {bubble: newTopicBubble, service} = makeServiceBubble();
          newTopicBubble.classList.add('bubble-last', 'botforum-new-topic-bubble');
          service.append(new BotforumNewTopic());
          bubbles.chatInner.append(newTopicBubble);
          newTopicBubble.scrollIntoView({block: 'center', behavior: 'instant'});
        } else if(action.type === 'unknownUser') {
          const now = Math.floor(Date.now() / 1000);
          const origSettings = bubbles.peerSettings;
          const origEmpty = bubbles.emptyPlaceholderBubble;
          const user = apiManagerProxy.getUser(peerId) || {_: 'user', id: peerId, first_name: 'Alex', pFlags: {}};
          const stranger = {...user, pFlags: {...user.pFlags, contact: undefined, verified: undefined, support: undefined}, bot_verification_icon: undefined};
          await toolbox!.stubManager('appUsersManager', 'getUser', (id: UserId) => id === peerId ? stranger : apiManagerProxy.getUser(id));
          await toolbox!.stubManager('appUsersManager', 'getCommonChats', () => ({_: 'messages.chats', chats: []}));
          bubbles.peerSettings = {
            _: 'peerSettings',
            pFlags: {},
            phone_country: 'US',
            registration_month: '03.2024',
            name_change_date: now - 3 * 86400,
            photo_change_date: now - 5 * 86400
          };
          await bubbles.renderUnknownUserPlaceholder({_: 'userFull', id: peerId, pFlags: {}, common_chats_count: 2});
          if(bubbles.emptyPlaceholderBubble && bubbles.emptyPlaceholderBubble !== origEmpty) {
            injected.push(bubbles.emptyPlaceholderBubble);
            bubbles.emptyPlaceholderBubble = origEmpty;
          }
          bubbles.peerSettings = origSettings;
        }
        await toolbox!.sleep(400);
      } else if(action.kind === 'translationBar') {
        const [{appSettings, setAppSettingsSilent}, {processMessageForTranslation}] = await Promise.all([
          appImport('/src/stores/appSettings.ts'),
          appImport('/src/stores/peerLanguage.ts')
        ]);
        const prevEnabled = appSettings.translations.enabled;
        const prevDoNot = [...(appSettings.translations.doNotTranslate || [])];
        const prevPeerEnabled = appSettings.translations.enabledPeers?.[peerId];
        const prevPremium = rootScope.premium;
        await toolbox!.stubManager('appTranslationsManager', 'translateText', () => ({_: 'textWithEntities', text: 'Translated text', entities: []}));
        rootScope.premium = true;
        rootScope.dispatchEventSingle('premium_toggle', true);
        setAppSettingsSilent('translations', 'enabled', true);
        setAppSettingsSilent('translations', 'doNotTranslate', prevDoNot.filter((l: string) => l !== 'es'));
        for(const message of messages) {
          await processMessageForTranslation(peerId, message.mid, message).catch(() => {});
        }
        if(action.mode === 'original') {
          setAppSettingsSilent('translations', 'enabledPeers', peerId, true);
        }
        cleanups.push(async() => {
          setAppSettingsSilent('translations', 'enabledPeers', peerId, prevPeerEnabled);
          setAppSettingsSilent('translations', 'enabled', prevEnabled);
          setAppSettingsSilent('translations', 'doNotTranslate', prevDoNot);
          rootScope.premium = prevPremium;
          rootScope.dispatchEventSingle('premium_toggle', prevPremium);
          await restoreLookups();
        });
        const plate = await waitForSelector('.pinned-translation:not(.hide)');
        if(action.mode === 'menu') press('.pinned-translation-menu', plate);
        await toolbox!.sleep(400);
      } else if(action.kind === 'reactionsMenu') {
        const [{ChatReactionsMenu}, {bindManagersToSession}, {getMiddleware}] = await Promise.all([
          appImport('/src/components/chat/reactionsMenu.ts'),
          appImport('/src/lib/accounts/bindManagersToAccount.ts'),
          appImport('/src/helpers/middleware.ts')
        ]);
        const mh = getMiddleware();
        const prevPremium = rootScope.premium;
        if(action.mode === 'tagPremium') {
          rootScope.premium = false;
        }
        if(action.mode === 'effects') {
          const effects = await rootScope.managers.appReactionsManager.getAvailableEffects();
          const sample = [
            ...effects.filter((effect: any) => effect.effect_animation_id).slice(0, 6),
            ...effects.filter((effect: any) => !effect.effect_animation_id).slice(0, 12)
          ];
          await toolbox!.stubManager('appReactionsManager', 'getAvailableEffects', () => sample, {cached: true});
        }
        if(action.mode === 'clearRecent' && ctx.sticker) {
          await toolbox!.stubManager('appReactionsManager', 'getRecentReactions', () => [
            {_: 'reactionCustomEmoji', document_id: ctx.sticker.id}
          ]);
        }
        // * past the chat list on a desktop, in the middle of a phone
        const left = Math.min(420, (innerWidth - 290) / 2);
        const menu = new ChatReactionsMenu({
          managers: bindManagersToSession(rootScope.managers),
          type: 'horizontal',
          middleware: mh.get(),
          onFinish: () => {},
          isTags: action.mode === 'tagPremium',
          isEffects: action.mode === 'effects',
          getOpenPosition: () => new DOMRect(left, 260, 320, 44)
        });
        const host = document.createElement('div');
        host.className = 'btn-menu active has-items-wrapper';
        Object.assign(host.style, {position: 'fixed', left: `${left}px`, top: '260px', width: '290px', zIndex: '100'});
        host.append(menu.widthContainer);
        document.body.append(host);
        cleanups.push(async() => {
          menu.closeExpanded();
          mh.destroy();
          host.remove();
          if(action.mode === 'tagPremium') rootScope.premium = prevPremium;
          else await restoreLookups();
        });
        await menu.init(action.mode === 'effects' ? undefined : apiManagerProxy.getMessageByPeer(peerId, messages[0].mid));
        await menu.rendered;
        if(action.mode === 'effects' || action.mode === 'clearRecent') {
          press('.btn-menu-reactions-more', menu.widthContainer);
          host.hidden = true;
          await waitForSelector('.emoji-dropdown.active .category-title');
          await toolbox!.sleep(600);
          if(action.mode === 'clearRecent') {
            (await waitForSelector('.emoji-dropdown .category-title .btn-icon')).click();
            await waitForSelector('.popup');
            await toolbox!.sleep(400);
          }
        }
      } else if(action.kind === 'reactionContextShowAll') {
        const now = Math.floor(Date.now() / 1000);
        await toolbox!.stubManager('appReactionsManager', 'getMessageReactionsList', () => ({
          _: 'messages.messageReactionsList',
          pFlags: {},
          count: 8,
          reactions: [ctx.user, ctx.myId].map((id) => ({
            _: 'messagePeerReaction',
            pFlags: {my: id === ctx.myId},
            peer_id: {_: 'peerUser', user_id: id},
            reaction: {_: 'reactionEmoji', emoticon: '👍'},
            date: now - 60
          })),
          chats: [],
          users: []
        }));
        await toolbox!.stubManager('appReactionsManager', 'canDeleteParticipantReactions', () => true);
        cleanups.push(restoreLookups);
        const bubble = getBubble(0);
        const pill = await waitForSelector('reaction-element', bubble);
        await chat.contextMenu.openReactionContextMenu(pill, pill.parentElement);
        await waitForSelector('.reaction-context-menu');
        await toolbox!.sleep(300);
      } else if(action.kind === 'stickersContext') {
        if(action.mode === 'emojiStatus') {
          const [{openEmojiStatusPicker}, {bindManagersToSession}] = await Promise.all([
            appImport('/src/components/sidebarLeft/emojiStatusPicker.tsx'),
            appImport('/src/lib/accounts/bindManagersToAccount.ts')
          ]);
          const anchor = chat.topbar.container as HTMLElement;
          openEmojiStatusPicker({managers: bindManagersToSession(rootScope.managers), anchorElement: anchor});
          cleanups.push(() => {
            openEmojiStatusPicker({managers: bindManagersToSession(rootScope.managers), anchorElement: anchor});
          });
          const item = await waitForSelector('.emoji-dropdown.is-standalone.active .custom-emoji');
          fireContextMenu(item);
          await waitForSelector('.btn-menu');
          await toolbox!.sleep(300);
        } else {
          if(action.mode === 'customEmoji') {
            cleanups.push(await toolbox!.setPremium(true));
            const {documents} = await rootScope.managers.appStickersManager.getLocalStickerSet('inputStickerSetEmojiDefaultStatuses');
            const recent = await rootScope.managers.appEmojiManager.getRecentEmojis('native');
            await toolbox!.stubManager('appEmojiManager', 'getRecentEmojis', (kind: string) =>
              kind === 'custom' ? documents.slice(0, 8).map((doc: any) => doc.id) : recent);
            cleanups.push(restoreLookups);
          }
          const toggleBtn = chat.input.chatInput.querySelector('.toggle-emoticons') as HTMLElement;
          toggleBtn.click();
          const dropdownEl = await waitForSelector('.emoji-dropdown.active');
          cleanups.push(() => {
            if(dropdownEl.classList.contains('active')) toggleBtn.click();
          });
          await toolbox!.sleep(400);
          const tabSelector = action.mode === 'sticker' ? '.emoji-tabs-stickers' :
            action.mode === 'gif' ? '.emoji-tabs-gifs' :
            '.emoji-tabs-emoji';
          press(tabSelector, dropdownEl);
          await toolbox!.sleep(800);
          const selector = action.mode === 'sticker' ? '.stickers-padding .emoticons-content .super-sticker.media-sticker-wrapper' :
            action.mode === 'gif' ? '.gif' :
            '.emoticons-content .super-emoji-custom .custom-emoji';
          const item = await waitForSelector(selector, dropdownEl);
          fireContextMenu(item);
          await waitForSelector('.btn-menu.active .btn-menu-item');
          await toolbox!.sleep(300);
        }
      } else if(action.kind === 'topbarStatus') {
        const subtitle = chat.topbar.subtitle as HTMLElement;
        const saved = [...subtitle.childNodes];
        const wasHidden = subtitle.classList.contains('hide');
        if(action.mode === 'kicked') {
          const {default: getChatMembersString} = await appImport('/src/components/wrappers/getChatMembersString.ts');
          const el = getChatMembersString(990004, rootScope.managers, {_: 'chatForbidden', id: 990004, title: 'Old Group'});
          subtitle.replaceChildren(el as HTMLElement);
        } else {
          const {default: getUserStatusString} = await appImport('/src/components/wrappers/getUserStatusString.ts');
          const user = action.mode === 'replies' ?
            {_: 'user', id: 1271266957, first_name: 'Replies', pFlags: {}} :
            action.mode === 'support' ?
              {_: 'user', id: 424000, first_name: 'Telegram Support', pFlags: {support: true}} :
              {_: 'user', id: peerId, first_name: 'Alex', status: {_: 'userStatusLastWeek'}, pFlags: {}};
          subtitle.replaceChildren(getUserStatusString(user));
        }
        subtitle.classList.remove('hide');
        cleanups.push(() => {
          subtitle.replaceChildren(...saved);
          subtitle.classList.toggle('hide', wasHidden);
        });
        await toolbox!.sleep(200);
      } else if(action.kind === 'forumAllMessages') {
        const {hotReloadGuard} = await appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
        const {BotforumTab} = await appImport('/src/components/forumTab/botforumTab.ts');
        const toggle = (show: boolean) => hotReloadGuard.appDialogsManager.toggleForumTabByPeerId(peerId, show, false, BotforumTab);
        await toolbox!.stubManager('dialogsStorage', 'getDialogs', () => ({dialogs: [], count: 0, isEnd: true}));
        cleanups.push(restoreLookups, () => toggle(false));
        await toggle(true);
        await waitForSelector('#column-left [data-is-all-chats="true"]');
        await toolbox!.sleep(500);
      } else if(action.kind === 'chatlistDraft') {
        const {hotReloadGuard} = await appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
        const dialog = await rootScope.managers.appMessagesManager.getDialogOnly(peerId);
        if(!dialog) throw new Error('the chat has no dialog to show a draft');
        const fakeDraft = {_: 'draftMessage', pFlags: {}, message: 'See you tomorrow', date: Math.floor(Date.now() / 1000)};
        cleanups.push(() => hotReloadGuard.appDialogsManager.setLastMessageN({dialog}));
        showLeftColumn();
        await hotReloadGuard.appDialogsManager.setLastMessageN({
          dialog: {...dialog, draft: fakeDraft}
        });
        await toolbox!.sleep(400);
      } else if(action.kind === 'businessHoursNextDay') {
        const {hotReloadGuard} = await appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
        const origFull = await rootScope.managers.appProfileManager.getProfile(peerId).catch(() => ({_: 'userFull', id: peerId, pFlags: {}}));
        const localOffsetSec = -new Date().getTimezoneOffset() * 60;
        const patchedFull = {
          ...origFull,
          business_work_hours: {
            _: 'businessWorkHours',
            pFlags: {},
            timezone_id: 'LocalMock',
            weekly_open: [{
              _: 'businessWeeklyOpen',
              start_minute: 22 * 60,
              end_minute: 26 * 60
            }]
          }
        };
        // * a copy each time, as from the worker: the store changes what it is given in place
        for(const method of ['getProfile', 'getProfileByPeerId', 'getCachedFullUser']) {
          await toolbox!.stubManager('appProfileManager', method, () => ({...patchedFull}));
        }
        await toolbox!.stubManager('apiManager', 'getTimezonesList', () => ({
          _: 'help.timezonesList',
          hash: 0,
          timezones: [{_: 'timezone', id: 'LocalMock', name: 'Local', utc_offset: localOffsetSec}]
        }));
        hotReloadGuard.appSidebarRight.toggleSidebar(true);
        rootScope.dispatchEventSingle('peer_full_update', peerId);
        cleanups.push(async() => {
          hotReloadGuard.appSidebarRight.toggleSidebar(false);
          await restoreLookups();
          rootScope.dispatchEventSingle('peer_full_update', peerId);
        });
        (await waitForSelector('#column-right .business-hours-container')).click();
        await toolbox!.sleep(500);
      } else if(action.kind === 'languagesCount') {
        showLeftColumn();
        const [{appSettings, setAppSettingsSilent}, {hotReloadGuard}] = await Promise.all([
          appImport('/src/stores/appSettings.ts'),
          appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx')
        ]);
        const prevShow = appSettings.translations.showInMenu;
        const prevDoNot = [...(appSettings.translations.doNotTranslate || [])];
        setAppSettingsSilent('translations', 'showInMenu', true);
        setAppSettingsSilent('translations', 'doNotTranslate', ['en', 'es', 'fr']);
        const tab = hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppLanguageTab);
        await tab.open();
        cleanups.push(() => {
          tab.close();
          setAppSettingsSilent('translations', 'showInMenu', prevShow);
          setAppSettingsSilent('translations', 'doNotTranslate', prevDoNot);
        });
        await toolbox!.sleep(500);
      } else if(action.kind === 'sessionsFreshReset') {
        showLeftColumn();
        const {hotReloadGuard} = await appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
        const now = Math.floor(Date.now() / 1000);
        const authorizations = [{
          _: 'authorization',
          pFlags: {current: true},
          hash: '0',
          device_model: 'Chrome',
          platform: 'Linux',
          system_version: 'Linux',
          api_id: 2496,
          app_name: 'Telegram Web',
          app_version: '2.3',
          date_created: now - 3600,
          date_active: now,
          ip: '127.0.0.1',
          country: 'Germany',
          region: 'Berlin'
        }, {
          _: 'authorization',
          pFlags: {},
          hash: '12345',
          device_model: 'iPhone 15',
          platform: 'iOS',
          system_version: '18.0',
          api_id: 1,
          app_name: 'Telegram iOS',
          app_version: '11.0',
          date_created: now - 86400,
          date_active: now - 600,
          ip: '127.0.0.2',
          country: 'France',
          region: 'Paris'
        }];
        await toolbox!.stubManager('appAccountManager', 'getAuthorizations', () => ({
          _: 'account.authorizations',
          authorization_ttl_days: 180,
          authorizations
        }));
        await toolbox!.stubManager('appAccountManager', 'resetAuthorization', () => Promise.reject({type: 'FRESH_RESET_AUTHORISATION_FORBIDDEN'}));
        const tab = hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppActiveSessionsTab);
        await tab.open({authorizations, ttlDays: 180});
        cleanups.push(async() => {
          tab.close();
          await restoreLookups();
        });
        await toolbox!.sleep(500);
        const row = Array.from(document.querySelectorAll<HTMLElement>('#column-left .session-row')).find((r) => /iPhone 15/.test(r.textContent));
        if(!row) throw new Error('Missing fixture session');
        fireContextMenu(row);
        const termMenuItem = await waitForSelector('.btn-menu.active .btn-menu-item.danger');
        termMenuItem.click();
        const confirmBtn = await waitForSelector('.popup .popup-button.danger, .popup .btn-primary.danger');
        if(!toolbox!.scan(['.popup']).some(({key}) => key === 'TerminateSessionText')) throw new Error('Missing session confirmation');
        confirmBtn.click();
        await waitForSelector('.toast.is-visible');
        await toolbox!.sleep(300);
      } else if(action.kind === 'paidMediaPurchased') {
        await toolbox!.stubManager('appPaymentsManager', 'getInputInvoiceByPeerId', () => ({
          _: 'inputInvoiceMessage',
          peer: {_: 'inputPeerUser', user_id: peerId, access_hash: '0'},
          msg_id: messages[0].id
        }));
        const form = {
          _: 'payments.paymentFormStars',
          pFlags: {},
          form_id: '1',
          bot_id: ctx.bot,
          title: 'Paid Media',
          description: '',
          invoice: {
            _: 'invoice',
            pFlags: {},
            currency: 'XTR',
            prices: [{_: 'labeledPrice', label: 'Unlock', amount: 50}]
          },
          users: [] as never[]
        };
        let opened = false;
        await toolbox!.stubManager('appPaymentsManager', 'getPaymentForm', () => {
          opened = true;
          return form;
        });
        await toolbox!.stubManager('appPaymentsManager', 'getStarsStatus', () => ({
          _: 'payments.starsStatus',
          pFlags: {},
          balance: {_: 'starsAmount', amount: 500, nanos: 0},
          chats: [],
          users: []
        }));
        cleanups.push(restoreLookups);
        const bubble = getBubble(0);
        const buyBtn = bubble.querySelector<HTMLElement>('.is-buy .extended-media-buy');
        buyBtn!.click();
        const payBtn = await waitForSelector('.popup-stars-pay .popup-footer-button');
        if(!opened) throw new Error('Missing mock Stars form');
        const {default: PopupElement} = await appImport('/src/components/popups/indexTsx.tsx');
        const payment = PopupElement.POPUPS.find((popup: any) => popup.element?.contains(payBtn));
        if(!payment) throw new Error('Missing fixture popup');
        // Model a payment that finishes after the user closes the form. Popup teardown closes all earlier tooltips.
        await toolbox!.stubManager('appPaymentsManager', 'sendStarsForm', async() => {
          await payment.destroy();
          return {_: 'payments.paymentResult', updates: {_: 'updatesTooLong'}};
        });
        payBtn.click();
        await waitForSelector('.tooltip.chat-toast.is-visible');
      }
    },

    async giveawayInfo(peerId: PeerId, mid: number, info: any) {
      const {apiManagerProxy} = await load();
      cleanups.push(restoreLookups);
      await window.__langShotsApp!.stubManager('appPaymentsManager', 'getGiveawayInfo', () => info);
      const {onGiveawayClick} = await appImport('/src/components/chat/giveaway.tsx');
      onGiveawayClick(apiManagerProxy.getMessageByPeer(peerId, mid));
    },

    async open(peerId: PeerId) {
      const {appImManager, rootScope} = await load();
      // * at its newest message: a chat opens at its unread cursor otherwise, which may be pages above the end
      const lastMsgId = (await rootScope.managers.appMessagesManager.getDialogOnly(peerId))?.top_message;
      const at = lastMsgId ? {lastMsgId} : {};
      if(appImManager.chat?.peerId !== peerId) {
        appImManager.setInnerPeer({peerId, ...at});
      } else if(!appImManager.chat.bubbles?.scrollable?.loadedAll?.bottom) {
        appImManager.chat.setMessageId(at);
      }

      const deadline = Date.now() + 30_000;
      while(Date.now() < deadline) {
        const chat = appImManager.chat;
        if(chat?.peerId === peerId && chat.bubbles?.scrollable?.loadedAll?.bottom && !chat.setPeerPromise) {
          return true;
        }

        await new Promise((resolve) => setTimeout(resolve, 200));
      }

      return false;
    },

    /** The messages as the chat gets a new one from the worker: all of the screen's into the mirror, then the event for those shown */
    async show(all: any[], messages: any[]) {
      const {appImManager} = await load();
      const chat = appImManager.chat;
      const hydratedMessages = messages.map(toUint8Arrays);
      await window.__langShotsApp!.injectMessages(all.map(toUint8Arrays), hydratedMessages);

      shown = {peerId: chat.peerId, mids: hydratedMessages.map((message) => message.mid)};
      if(!shown.mids.length) return [];
      const deadline = Date.now() + 15_000;
      let missing: number[];
      do {
        await new Promise((resolve) => setTimeout(resolve, 200));
        missing = shown.mids.filter((mid) => !chat.bubbles.getBubble(chat.peerId + '_' + mid));
      } while(missing.length && Date.now() < deadline);
      await Promise.all([...chat.bubbles.renderNewPromises]).catch(() => {});
      // * a bubble whose rendering failed is taken out again: counted once they have settled
      missing = shown.mids.filter((mid) => !(chat.bubbles.getBubble(chat.peerId + '_' + mid) as HTMLElement)?.isConnected);
      // the first of them under the top bar: what grows while it loads (media, stickers) only pushes the rest down
      await new Promise((resolve) => setTimeout(resolve, 300));
      const first = shown.mids.map((mid) => chat.bubbles.getBubble(chat.peerId + '_' + mid)).find(Boolean) as HTMLElement;
      const scrollable = chat.bubbles.scrollable.container as HTMLElement;
      if(first) scrollable.scrollTop += first.getBoundingClientRect().top - scrollable.getBoundingClientRect().top - 80;
      return missing;
    },

    /** Takes them out of this tab again, as a deletion the worker reported would; false when something of theirs may be left */
    async hide() {
      await window.__langShotsApp!.dismissOverlays();
      const {hideToast} = await appImport('/src/components/toast.ts');
      hideToast();
      document.querySelectorAll('.tooltip').forEach((el) => el.remove());
      let clean = true;
      while(cleanups.length) {
        try {
          await cleanups.pop()!();
        } catch{
          clean = false;
        }
      }
      if(!shown) return clean;
      const {rootScope} = await load();
      if(shown.mids.length) {
        rootScope.dispatchEventSingle('history_delete', {peerId: shown.peerId, msgs: new Set(shown.mids)});
      }
      shown = undefined;
      return clean;
    }
  };
};

const sceneFrom: {[scene in Scene]: Draft['from']} = {
  self: 'me',
  user: 'peer',
  bot: 'peer',
  group: 'user',
  channel: 'peer',
  basic: 'user'
};

function scenePeerId(scene: Scene, c: ChatContext) {
  return scene === 'self' ? c.myId : c[scene];
}

let nextId = 0;
/** A draft made into the message the worker would have saved: ids, peer, author, date, the reply */
function buildMessages(screen: ChatScreen, c: ChatContext) {
  const peerId = scenePeerId(screen.scene, c);
  const isChannel = screen.scene === 'group' || screen.scene === 'channel';
  const peer = peerId > 0 ? {_: 'peerUser', user_id: peerId} :
    isChannel ? {_: 'peerChannel', channel_id: -peerId} : {_: 'peerChat', chat_id: -peerId};

  const messages: any[] = [];
  const hiddenSet = new Set<number>();
  screen.drafts(c).forEach((draft, idx) => {
    const {from = sceneFrom[screen.scene], replyTo, hidden, ...fields} = draft;
    const targetPeerId = fields.peerId ?? peerId;
    const targetIsChannel = targetPeerId < 0 && (fields.peer_id?._ === 'peerChannel' || isChannel);
    const id = FAKE_ID_BASE + ++nextId;
    const mid = targetIsChannel ? 0x100000000 + id : id;
    const fromId = from === 'me' ? c.myId : from === 'user' ? c.user : peerId;
    const isPost = screen.scene === 'channel' && from !== 'me';
    const message: any = {
      _: fields.action ? 'messageService' : 'message',
      id,
      mid,
      peerId: targetPeerId,
      peer_id: peer,
      fromId,
      from_id: isPost ? undefined : (fromId > 0 ? {_: 'peerUser', user_id: fromId} : {_: 'peerChannel', channel_id: -fromId}),
      date: c.now - 60 * (20 - idx),
      pFlags: {
        out: fromId === c.myId || screen.scene === 'self' ? true : undefined,
        post: isPost || undefined
      },
      ...(fields.action ? {} : {message: '', entities: []}),
      ...fields
    };

    // * what appMessagesManager derives from the header when it saves a message, which these never go through
    if(message.message) message.totalEntities ??= message.entities ?? [];
    const fwdFrom = message.fwd_from?.from_id;
    if(fwdFrom) message.fwdFromId = fwdFrom.channel_id ? -fwdFrom.channel_id : fwdFrom.user_id;

    if(replyTo !== undefined) {
      const target = messages[replyTo];
      message.reply_to = {
        _: 'messageReplyHeader',
        pFlags: {},
        reply_to_msg_id: target.id,
        ...(target.peerId !== message.peerId ? {reply_to_peer_id: target.peer_id} : {})
      };
      message.reply_to_mid = target.mid;
    } else if(message.reply_to?.reply_to_msg_id) {
      message.reply_to_mid = isChannel ? 0x100000000 + message.reply_to.reply_to_msg_id : message.reply_to.reply_to_msg_id;
    }

    if(hidden) hiddenSet.add(mid);
    messages.push(message);
  });

  return {messages, visible: messages.filter((message) => !hiddenSet.has(message.mid))};
}

test.afterAll(() => {
  finishRun();
});

const selected = (screen: ChatScreen) => !ONLY || ONLY.includes(screen.name);
const desktop = CHAT_SCREENS.filter(selected);
const touch = CHAT_SCREENS.filter(({name}) => name === 'user-summary' || name === 'reaction-context-show-all')
.map((screen) => ({
  ...screen,
  name: `${screen.name}-touch`,
  drafts: (c: ChatContext) => screen.name === 'user-summary' ?
    [...screen.drafts(c), {media: {_: 'messageMediaUnknown'}}] : screen.drafts(c)
})).filter(selected);

if(desktop.length) test('Chat messages', ({page}, testInfo) => walkChat(page, testInfo, desktop));
if(touch.length) test.describe('Touch chat', () => {
  test.use({hasTouch: true, userAgent: devices['Pixel 7'].userAgent});
  test('Chat messages', ({page}, testInfo) => walkChat(page, testInfo, touch));
});

async function walkChat(page: Page, testInfo: TestInfo, screens: ChatScreen[]) {
  const {width, height} = page.viewportSize()!;
  startRun({runner: 'chat', viewport: {name: testInfo.project.name, w: width, h: height}});

  let context!: ChatContext;
  const boot = async(page: Page) => {
    const marked = await bootApp(page);
    await page.evaluate(PAGE_HELPERS);
    await page.evaluate((cfg) => (window as any).__langShotsChat.stubLookups(cfg), {
      communityId: FAKE_COMMUNITY_ID,
      nonContactUserId: FAKE_NON_CONTACT_USER_ID,
      monoforumChannelId: FAKE_MONOFORUM_CHANNEL_ID,
      expiredStoryId: EXPIRED_STORY_ID,
      liveStoryId: LIVE_STORY_ID,
      jpegBytes: FAKE_JPEG_BYTES
    });
    // * on a page started again too: until it has asked, it does not know the walks' own group and channel
    const found = await page.evaluate(() => (window as any).__langShotsChat.context());
    context ??= found;
    return marked;
  };

  // a bubble the chat did not draw is photographed all the same: the rest of the screen stands
  const absent: string[] = [];
  const marked = await boot(page);
  const shots = screens.flatMap((screen) => {
    let built: {messages: any[], visible: any[]};
    const visibleCount = screen.drafts(context).filter((draft) => !draft.hidden).length;
    const count = screen.perShot ? Math.max(1, Math.ceil(visibleCount / screen.perShot)) : 1;
    return Array.from({length: count}, (_, shot) => ({
      item: count > 1 ? `${screen.name}-${shot + 1}` : screen.name,
      roots: screen.roots || (screen.giveawayInfo ? [BUBBLES, '.popup'] : undefined),
      open: async(page: Page) => {
        const peerId = scenePeerId(screen.scene, context);
        if(!peerId) throw new Error(`the account has no chat of the kind "${screen.scene}"`);
        if(!await page.evaluate((peerId) => (window as any).__langShotsChat.open(peerId), peerId)) {
          throw new Error('the chat did not finish opening in 30 s');
        }
        // built once for every shot, so a reply finds what it answers in the mirror whichever shot shows it
        context.now = Math.floor(Date.now() / 1000);
        built ??= buildMessages(screen, context);
        const shown = screen.perShot ? built.visible.slice(shot * screen.perShot, (shot + 1) * screen.perShot) : built.visible;
        if(screen.afterShow) {
          await page.evaluate(([action, shown]) => (window as any).__langShotsChat.beforeShow(action, shown), [screen.afterShow, shown] as const);
        }
        const missing: number[] = await page.evaluate(([all, shown]) => (window as any).__langShotsChat.show(all, shown), [built.messages, shown]);
        if(shown.length && missing.length === shown.length) throw new Error('none of its messages was drawn: the screen would be the chat\'s own');
        if(missing.length) absent.push(`${screen.name}: no bubble for ${missing.length} message(s)`);
        if(screen.afterShow) {
          await page.evaluate(([action, peerId, shown, ctx]) => (window as any).__langShotsChat.afterShow(action, peerId, shown, ctx), [screen.afterShow, peerId, shown, {
            myId: context.myId,
            user: context.user,
            bot: context.bot,
            sticker: context.sticker
          }] as const);
        }
        if(screen.giveawayInfo) {
          const {message, info} = screen.giveawayInfo;
          await page.evaluate(([peerId, mid, info]) => (window as any).__langShotsChat.giveawayInfo(peerId, mid, info), [peerId, built.messages[message].mid, info(context)]);
          await page.locator('.popup').last().waitFor({state: 'visible', timeout: 10_000});
        }
      }
    }));
  });
  const {captured, failed, overlaid} = await walkScreens({
    page,
    testInfo,
    surface: 'chat',
    makeSteps: (page) => page,
    roots: [BUBBLES],
    boot,
    marked,
    back: (page) => page.evaluate(() => (window as any).__langShotsChat.hide()),
    screens: shots
  });

  console.log(`LANGSHOTS chat peers ${JSON.stringify({...context, gift: !!context?.gift, sticker: !!context?.sticker})}`);
  await testInfo.attach('langshots-chat.json', {body: JSON.stringify({captured, failed, absent}, null, 2), contentType: 'application/json'});
  console.log(`LANGSHOTS chat captured=${captured.length} failed=${failed.length}`);
  for(const line of [...failed, ...absent]) console.log('  ' + line);
  expect(overlaid, 'the dev server\'s error overlay kept screens from being photographed').toBe(false);
  expect(captured.length, 'the walk barely showed anything').toBeGreaterThan(shots.length / 2);
}
