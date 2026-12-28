import {Component} from 'solid-js';
import deferredPromise from '@helpers/cancellablePromise';
import {formatFullSentTime} from '@helpers/date';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import wrapLeftToRight from '@helpers/dom/wrapLeftToRight';
import formatStarsIncome from '@helpers/formatStarsIncome';
import {DialogElement} from '@components/dialogElement';
import {i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import AppSelectPeers from '@components/appSelectPeers';
import {StarsAmount} from '@components/stars/starsAmount';
import Row from '@components/rowTsx';
import Section from '@components/section';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import UsernameRow from '@components/usernameRow';
import {ChatInviteLink, getImportersLoader} from './chatInviteLinkShared';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppChatInviteLinkTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getServerTime} from '@stores/serverTime';

const ChatInviteLinkTab: Component = () => {
  const [tab] = useSuperTab<typeof AppChatInviteLinkTab>();
  const promiseCollector = usePromiseCollector();
  const {chatId, chatInvite, menuButtons, actions, onUpdate} = tab.payload;

  promiseCollector.collect((async() => {
    const isBroadcast = await tab.managers.appChatsManager.isBroadcast(chatId);
    if(chatInvite.title) {
      tab.title.replaceChildren(wrapEmojiText(chatInvite.title));
    }

    {
      const expiringDate = chatInvite.expire_date && chatInvite.expire_date > getServerTime() ? chatInvite.expire_date : undefined;
      const isUsageLimit = chatInvite.usage_limit && chatInvite.usage_limit <= (chatInvite.usage || 0);
      const inviteLink = new ChatInviteLink({
        buttons: menuButtons,
        listenerSetter: tab.listenerSetter,
        url: chatInvite.link,
        actions
      });

      inviteLink.setChatInvite(chatInvite);

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section
          name="InviteLink"
          caption={isUsageLimit ? 'LinkIsExpiredLimitReached' : (expiringDate ? 'InviteLinks.ExpiresCaption' : (chatInvite.expire_date ? 'LinkIsExpired' : undefined))}
          captionArgs={expiringDate ? [formatFullSentTime(expiringDate)] : undefined}
        >
          {inviteLink.container}
        </Section>
      ), tab.middlewareHelper.get()));
    }

    {
      const div = document.createElement('div');
      div.classList.add('chatlist-container');

      const list = hotReloadGuard.appDialogsManager.createChatList({new: true});
      div.append(list);

      const peerId = chatInvite.admin_id.toPeerId(false);
      const {dom} = hotReloadGuard.appDialogsManager.addDialogNew({
        peerId,
        container: list,
        rippleEnabled: true,
        avatarSize: 'abitbigger',
        meAsSaved: false,
        wrapOptions: {
          middleware: tab.middlewareHelper.get()
        }
      });

      dom.titleSpan.classList.add('text-bold');
      attachClickEvent(dom.listEl, () => {
        hotReloadGuard.appImManager.setInnerPeer({peerId});
      }, {listenerSetter: tab.listenerSetter});

      dom.lastMessageSpan.append(formatFullSentTime(chatInvite.date));

      tab.scrollable.append(wrapSolidComponent(() => (
        <Section name="LinkCreatedeBy">
          {div}
        </Section>
      ), tab.middlewareHelper.get()));
    }

    if(chatInvite.subscription_pricing) {
      const stars = chatInvite.subscription_pricing.amount;
      const usage = chatInvite.usage ?? 0;
      const title = i18n('InviteLink.Observe.Fee.Title', [StarsAmount({stars}) as HTMLElement, usage]);
      const rate = await tab.managers.apiManager.getAppConfig().then((appConfig) => appConfig.stars_usd_withdraw_rate_x1000, (): undefined => undefined);
      const subtitle = rate ? i18n('InviteLink.Observe.Fee.Subtitle', [wrapLeftToRight(formatStarsIncome(usage * +stars, rate))]) : undefined;
      tab.scrollable.append(wrapSolidComponent(() => (
        <Section name="InviteLink.Observe.Fee">
          <UsernameRow
            isLink
            icon="link_paid"
            color="green"
            title={title}
            subtitle={subtitle}
          />
        </Section>
      ), tab.middlewareHelper.get()));
    }

    if(chatInvite.usage_limit && !chatInvite.usage && (!chatInvite.expire_date || chatInvite.expire_date > getServerTime())) {
      const usageLimit = chatInvite.usage_limit;
      tab.scrollable.append(wrapSolidComponent(() => (
        <Section>
          <Row>
            <Row.Title>{i18n('PeopleCanJoinViaLinkCount', [usageLimit])}</Row.Title>
          </Row>
        </Section>
      ), tab.middlewareHelper.get()));
    }

    const promises: Promise<any>[] = [];
    if(chatInvite.requested) {
      const {importersMap, load} = getImportersLoader({
        chatId,
        managers: tab.managers,
        link: chatInvite.link,
        requested: true
      });

      const dialogElements: Map<PeerId, DialogElement> = new Map();
      const onResult = async(result: Awaited<ReturnType<typeof load>>) => {
        const loadPromises: Promise<any>[] = [];
        result.result.forEach((peerId) => {
          const dialogElement = hotReloadGuard.appDialogsManager.addDialogNew({
            peerId,
            container: chatlist,
            rippleEnabled: true,
            avatarSize: 'abitbigger',
            append: true,
            loadPromises,
            wrapOptions: {
              middleware: tab.middlewareHelper.get()
            }
          });

          dialogElements.set(peerId, dialogElement);
          const importer = importersMap.get(peerId);
          if(importer) {
            dialogElement.dom.lastMessageSpan.append(formatFullSentTime(importer.date));
          }
        });

        return Promise.all(loadPromises);
      };

      const chatlist = hotReloadGuard.appDialogsManager.createChatList();
      const requestedCount = chatInvite.requested;
      const section = wrapSolidComponent(() => (
        <Section name="JoinRequests" nameArgs={[requestedCount]}>
          {chatlist}
        </Section>
      ), tab.middlewareHelper.get());
      tab.scrollable.append(section);

      let target: HTMLElement | undefined;
      const toggleRequest = async(add: boolean) => {
        const peerId = target?.dataset.peerId?.toPeerId();
        if(!peerId) {
          return;
        }

        const dialogElement = dialogElements.get(peerId);
        if(!dialogElement) {
          return;
        }

        const toggle = dialogElement.toggleDisability(true);
        try {
          await tab.managers.appChatsManager.hideChatJoinRequest(chatId, peerId, add);
          dialogElement.remove();
          dialogElements.delete(peerId);

          if(add) {
            chatInvite.usage = (chatInvite.usage || 0) + 1;
          }

          chatInvite.requested = (chatInvite.requested || 0) - 1;
          if(chatInvite.requested <= 0) {
            delete chatInvite.requested;
            section.remove();
          }

          onUpdate?.(chatInvite);
        } catch(err) {
          toggle();
        }
      };

      createContextMenu({
        buttons: [{
          icon: 'adduser',
          text: isBroadcast ? 'AddToChannel' : 'AddToGroup',
          onClick: () => toggleRequest(true)
        }, {
          icon: 'crossround',
          text: 'Dismiss',
          onClick: () => toggleRequest(false)
        }],
        listenTo: chatlist,
        listenerSetter: tab.listenerSetter,
        middleware: tab.middlewareHelper.get(),
        findElement: (e) => target = findUpClassName(e.target, 'chatlist-chat')
      });

      promises.push(load('', () => true).then(onResult));
    }

    if(chatInvite.usage) {
      const {importersMap, load} = getImportersLoader({
        chatId,
        managers: tab.managers,
        link: chatInvite.link,
        requested: false
      });

      const deferred = deferredPromise<void>();
      const selector = new AppSelectPeers({
        middleware: tab.middlewareHelper.get(),
        appendTo: tab.container,
        onSelect: (peerId) => {
          hotReloadGuard.appImManager.setInnerPeer({peerId});
        },
        peerType: ['custom'],
        getMoreCustom: load,
        getSubtitleForElement: (peerId) => {
          const date = importersMap.get(peerId)?.date;
          return date !== undefined ? formatFullSentTime(date) : undefined;
        },
        sectionNameLangPackKey: i18n('PeopleJoined', [chatInvite.usage]),
        onFirstRender: () => {
          deferred.resolve();
        },
        managers: tab.managers,
        noSearch: true,
        multiSelect: false
      });

      tab.content.remove();
      selector.scrollable.attachBorderListeners(tab.container);
      selector.scrollable.prepend(...Array.from(tab.scrollable.container.children));

      if(chatInvite.usage_limit) {
        const i = i18n('PeopleJoinedRemaining', [chatInvite.usage_limit - chatInvite.usage]);
        i.classList.add('sidebar-left-section-name-right');
        selector.section.title?.append(i);
      }

      promises.push(deferred);
    }

    await Promise.all(promises);
  })());

  return null;
};

export default ChatInviteLinkTab;
