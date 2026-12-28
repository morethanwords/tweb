import {Component} from 'solid-js';
import {hexToRgb, hslaToString, mixColors, rgbaToHsla} from '@helpers/color';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import Modes from '@config/modes';
import createContextMenu from '@helpers/dom/createContextMenu';
import customProperties from '@helpers/dom/customProperties';
import findUpClassName from '@helpers/dom/findUpClassName';
import toggleDisability from '@helpers/dom/toggleDisability';
import {MessagesExportedChatInvite} from '@layer';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {LangPackKey, i18n, joinElementsWith} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import lottieLoader from '@lib/lottie/lottieLoader';
import rootScope from '@lib/rootScope';
import Button from '@components/button';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import confirmationPopup from '@components/confirmationPopup';
import {StarsAmount} from '@components/stars/starsAmount';
import Section, {appendSectionContent} from '@components/section';
import UsernameRow from '@components/usernameRow';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {wrapLeftDuration} from '@components/wrappers/wrapDuration';
import {ChatInvite, ChatInviteActions, ChatInviteLink, getChatInviteLinksInitArgs, getChatInvitesLoader, isActiveInvite} from './chatInviteLinkShared';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {mountSolidComponent, wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import type {AppChatInviteLinkTab, AppChatInviteLinksTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import toastError from '@components/toastError';
import ScrollableLoader from '@helpers/scrollableLoader';
import lastItem from '@helpers/array/lastItem';
import {getServerTime} from '@stores/serverTime';
import {TEXT_LINK_ATTRIBUTE} from '@helpers/dom/linkPress';

const ChatInviteLinks: Component = () => {
  const [tab] = useSuperTab<typeof AppChatInviteLinksTab>();
  const promiseCollector = usePromiseCollector();
  const {chatId, adminId} = tab.payload;
  const p = tab.payload.p ?? getChatInviteLinksInitArgs(chatId, adminId);

  const menuButtonsActions: ChatInviteActions = {} as any;
  const actions = menuButtonsActions;

  promiseCollector.collect((async() => {
    const loadPromises: Promise<any>[] = [];
    const middleware = tab.middlewareHelper.get();
    const [chat, chatFull] = await Promise.all([
      tab.managers.appChatsManager.getChat(chatId),
      p.chatFull
    ]);

    const usernames = getPeerActiveUsernames(chat);
    const invitesLoader = getChatInvitesLoader({chatId, adminId, managers: tab.managers});

    tab.container.classList.add('chat-folders-container', 'chat-discussion-container');

    let stickerContainer: HTMLElement | undefined, caption: HTMLElement | undefined;
    if(!adminId) {
      stickerContainer = document.createElement('div');
      stickerContainer.classList.add('sticker-container');

      caption = document.createElement('div');
      caption.classList.add('caption');
      caption.append(i18n('ChannelLinkInfo'));
    }

    const wrapInviteTitle = (invite: ChatInvite) => {
      return invite.title ? wrapEmojiText(invite.title) : wrapPlainText(invite.link.split('://').pop() || '');
    };

    let inviteLink: ChatInviteLink,
      menuInvite: ChatInvite | undefined,
      menuItem: K | undefined,
      primaryInvite: ChatInvite | undefined,
      chatInviteLinkTab: InstanceType<typeof AppChatInviteLinkTab> | undefined;
    const menuButtons: ButtonMenuItemOptionsVerifiable[] = [{
      icon: 'copy',
      text: 'CopyLink',
      onClick: () => inviteLink.copyLink(menuInvite?.link),
      verify: () => !menuInvite?.pFlags?.revoked
    }, {
      icon: 'forward',
      text: 'ShareLink',
      onClick: () => {
        const url = menuInvite?.link || inviteLink.url;
        inviteLink.shareLink(url);
      },
      verify: () => !menuInvite ? true : isActiveInvite(menuInvite)
    }, {
      icon: 'edit',
      text: 'InviteLinks.Edit',
      onClick: actions.editLink = async() => {
        const _menuItem = menuItem;
        const editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditChatInviteLinkTab);
        editTab.eventListener.addEventListener('finish', (invite) => {
          if(_menuItem) {
            _menuItem.destroy();
            _menuItem.row.container.replaceWith(createInviteRow(invite).container);
          }
        });
        await editTab.open({
          chatId: chatId,
          invite: menuInvite
        });
        if(chatInviteLinkTab) {
          tab.slider.removeTabFromHistory(chatInviteLinkTab);
        }
      },
      verify: () => !!menuInvite && !menuInvite.pFlags.revoked
    }, {
      icon: 'delete',
      className: 'danger',
      text: 'RevokeLink',
      onClick: actions.revokeLink = async() => {
        const _menuItem = menuItem;
        await confirmationPopup({
          titleLangKey: 'RevokeLink',
          descriptionLangKey: 'RevokeAlert',
          button: {
            langKey: 'RevokeButton',
            isDanger: true
          }
        });

        const invite = _menuItem?.invite || primaryInvite;
        if(!invite) {
          return;
        }

        let chatInvite: MessagesExportedChatInvite;
        try {
          chatInvite = await tab.managers.appChatInvitesManager.editExportedChatInvite({
            chatId: chatId,
            link: invite.link,
            revoked: true
          });
        } catch(err) {
          toastError(err as ApiError, 'revoke invite link error');
          return;
        }

        const editedInvite = chatInvite.invite as ChatInvite;
        const newInvite = (chatInvite as MessagesExportedChatInvite.messagesExportedChatInviteReplaced).new_invite as ChatInvite;

        if(_menuItem) {
          if(newInvite) {
            _menuItem.row.container.replaceWith(createInviteRow(newInvite).container);
          }

          revokedLinksContent.prepend(_menuItem.row.container);
          _menuItem.update(editedInvite);
        } else {
          const row = createInviteRow(editedInvite);
          revokedLinksContent.prepend(row.container);
          primaryInvite = newInvite;
          invitesLoader.remember(primaryInvite?.link);
          if(primaryInvite) {
            inviteLink.setChatInvite(primaryInvite);
          }
        }

        onRevokedLinksUpdate();

        chatInviteLinkTab?.close();
      },
      verify: () => menuInvite ? !menuInvite.pFlags.revoked : !!primaryInvite
    }, {
      icon: 'delete',
      className: 'danger',
      text: 'DeleteLink',
      onClick: actions.deleteLink = () => {
        const _menuItem = menuItem;
        if(!_menuItem) {
          return;
        }
        tab.managers.appChatInvitesManager.deleteExportedChatInvite(
          chatId,
          _menuItem.invite.link
        ).then(() => {
          _menuItem.destroy(true);
          onRevokedLinksUpdate();

          chatInviteLinkTab?.close();
        }, (err: ApiError) => toastError(err, 'delete invite link error'));
      },
      verify: () => !!menuInvite?.pFlags?.revoked
    }];

    let inviteLinkSection: HTMLElement;
    {
      const captionArgs = adminId ? await Promise.all([
        wrapPeerTitle({peerId: adminId.toPeerId(false)}),
        wrapPeerTitle({peerId: chatId.toPeerId(true)})
      ]) : undefined;

      inviteLink = new ChatInviteLink({
        buttons: menuButtons,
        listenerSetter: tab.listenerSetter,
        actions: actions,
        withSubtitle: true
      });

      inviteLink.subtitle.setAttribute('role', 'button');
      inviteLink.subtitle.setAttribute(TEXT_LINK_ATTRIBUTE, '');
      if(Modes.a11y) inviteLink.subtitle.tabIndex = 0;
      attachClickEvent(inviteLink.subtitle, () => {
        if(primaryInvite) {
          openLink(primaryInvite);
        }
      }, {listenerSetter: tab.listenerSetter});

      inviteLinkSection = wrapSolidComponent(() => (
        <Section
          name="InviteLink"
          caption={adminId ? 'ManageLinks.Admin.Permanent.Desc' : undefined}
          captionArgs={captionArgs}
        >
          {inviteLink.container}
        </Section>
      ), tab.middlewareHelper.get());
    }

    let additionalLinks: HTMLElement, additionalLinksContent!: HTMLElement;
    {
      additionalLinks = wrapSolidComponent(() => (
        <Section
          name={adminId ? 'LinksCreatedByThisAdmin' : 'InviteLinks.Additional'}
          caption={adminId ? undefined : 'InviteLinks.Description'}
          contentProps={{ref: (element) => additionalLinksContent = element}}
        />
      ), tab.middlewareHelper.get());

      if(!adminId) {
        const btn = Button('btn-primary btn-transparent primary', {icon: 'plus', text: 'CreateNewLink'});

        attachClickEvent(btn, () => {
          const editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditChatInviteLinkTab);
          editTab.eventListener.addEventListener('finish', (chatInvite) => {
            const row = createInviteRow(chatInvite);
            if(primaryInvite || !additionalLinksContent.firstElementChild) {
              additionalLinksContent.prepend(row.container);
            } else {
              additionalLinksContent.firstElementChild.after(row.container);
            }
          });
          editTab.open({chatId: chatId});
        }, {listenerSetter: tab.listenerSetter});

        additionalLinksContent.append(btn);
        additionalLinksContent = appendSectionContent(additionalLinks);
      }
    }

    let adminsLinks: HTMLElement | undefined;
    if(!adminId) {
      let adminsLinksContent!: HTMLElement;
      const section = adminsLinks = wrapSolidComponent(() => (
        <Section
          name="LinksCreatedByOtherAdmins"
          contentProps={{ref: (element) => adminsLinksContent = element}}
        />
      ), tab.middlewareHelper.get());

      const promise = (p.adminsInvites || Promise.reject()).then((adminsInvites) => {
        let {admins} = adminsInvites;
        admins = admins.filter((admin) => admin.admin_id.toPeerId(false) !== rootScope.myId);
        if(!admins.length) {
          section.classList.add('hide');
          return;
        }

        const chatlist = hotReloadGuard.appDialogsManager.createChatList();
        const loadPromises: Promise<any>[] = [];
        admins.forEach((admin) => {
          const peerId = admin.admin_id.toPeerId(false);
          const {dom} = hotReloadGuard.appDialogsManager.addDialogNew({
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

          dom.lastMessageSpan.append(i18n('InviteLinkCount', [admin.invites_count]));
        });

        attachClickEvent(chatlist, (e) => {
          const target = findUpClassName(e.target, 'chatlist-chat');
          if(!target?.dataset.peerId) {
            return;
          }

          const peerId = target.dataset.peerId.toPeerId();
          const adminTab = tab.slider.createTab(hotReloadGuard.tabs.AppChatInviteLinksTab);
          adminTab.open({
            chatId: chatId,
            adminId: peerId.toUserId()
          });
        }, {listenerSetter: tab.listenerSetter});

        adminsLinksContent.append(chatlist);

        return Promise.all(loadPromises);
      }, () => {
        section.remove();
      });

      loadPromises.push(promise);
    }

    let revokedLinks: HTMLElement, revokedLinksContent!: HTMLElement;
    {
      revokedLinks = wrapSolidComponent(() => (
        <Section
          name="RevokedLinks"
          contentProps={{ref: (element) => revokedLinksContent = element}}
        />
      ), tab.middlewareHelper.get());

      const btn = Button('btn-primary btn-transparent danger', {icon: 'delete', text: 'DeleteAllRevokedLinks'});

      attachClickEvent(btn, async() => {
        await confirmationPopup({
          titleLangKey: 'DeleteAllRevokedLinks',
          descriptionLangKey: 'ManageLinks.DeleteAll.Confirm',
          button: {
            langKey: 'Delete',
            isDanger: true
          }
        });

        const toggle = toggleDisability(btn, true);
        try {
          await tab.managers.appChatInvitesManager.deleteRevokedExportedChatInvites(chatId, adminId);
        } catch(err) {
          toastError(err as ApiError, 'delete revoked links error');
          return;
        } finally {
          toggle();
        }

        invitesLoader.endRevoked();
        Array.from(revokedLinksContent.children).forEach((el) => {
          const cache = invitesMap.get(el as HTMLElement);
          cache?.destroy(true);
        });
        onRevokedLinksUpdate();
      }, {listenerSetter: tab.listenerSetter});

      revokedLinksContent.append(btn);
      revokedLinksContent = appendSectionContent(revokedLinks);
    }

    tab.scrollable.append(...[
      stickerContainer,
      caption,
      inviteLinkSection,
      additionalLinks,
      adminsLinks,
      revokedLinks
    ].filter((el): el is HTMLElement => !!el));

    const openLink = (invite: ChatInvite, item?: K) => {
      // * the menu and the actions are of one link: a second screen, opened by another press while the first one loads, would act on the wrong one
      if(chatInviteLinkTab) {
        return;
      }

      const detailTab = chatInviteLinkTab = tab.slider.createTab(hotReloadGuard.tabs.AppChatInviteLinkTab);
      detailTab.eventListener.addEventListener('close', () => {
        chatInviteLinkTab = menuItem = menuInvite = undefined;
      });
      detailTab.open({
        chatId: chatId,
        chatInvite: invite,
        menuButtons,
        actions,
        onUpdate: item?.update
      }).then(() => {
        // * not before: till then the list is on the screen, and the menu of the main link is the same one
        if(chatInviteLinkTab === detailTab) {
          menuItem = item;
          menuInvite = item?.invite;
        }
      });
    };

    attachClickEvent(tab.scrollable.container, (e) => {
      const container = findUpClassName(e.target, 'is-link');
      if(!container) {
        return;
      }

      const item = invitesMap.get(container);
      if(!item) {
        return;
      }

      openLink(item.invite, item);
    }, {listenerSetter: tab.listenerSetter});

    createContextMenu({
      buttons: menuButtons,
      listenTo: tab.scrollable.container,
      findElement: (e) => {
        const container = chatInviteLinkTab ? undefined : findUpClassName(e.target, 'is-link');
        if(container) {
          menuItem = invitesMap.get(container);
          menuInvite = menuItem?.invite;
        }

        return container;
      },
      onClose: () => menuItem = menuInvite = undefined,
      middleware,
      listenerSetter: tab.listenerSetter
    });

    const animationContainer = stickerContainer;
    const loadAnimationPromise = animationContainer && p.animationData ? p.animationData.then(async(cb) => {
      const player = await cb({
        container: animationContainer,
        loop: true,
        autoplay: true,
        width: 120,
        height: 120
      });

      return lottieLoader.waitForFirstFrame(player);
    }) : undefined;

    type InviteRow = {
      container: HTMLElement,
      title: HTMLElement,
      subtitle: HTMLElement,
      media: HTMLElement
    };
    type K = {
      row: InviteRow,
      invite: ChatInvite,
      update: (newInvite?: ChatInvite) => void,
      destroy: (unmount?: boolean) => void
    };
    const invitesMap: Map<HTMLElement, K> = new Map();
    const updateCallbacks: Set<() => void> = new Set();

    const createInviteRow = (invite: ChatInvite) => {
      invitesLoader.remember(invite.link);
      let title!: HTMLDivElement, subtitle!: HTMLDivElement, media!: HTMLDivElement;
      let priceElement: HTMLElement | undefined, subtitleRight: HTMLElement | undefined;
      if(invite.subscription_pricing) {
        priceElement = StarsAmount({
          stars: invite.subscription_pricing.amount
        }) as HTMLElement;
        subtitleRight = i18n('Stars.Subscriptions.PerMonth');
      }

      const mounted = mountSolidComponent(() => (
        <UsernameRow
          isLink
          icon={invite.subscription_pricing ? 'link_paid' : 'limit_link'}
          color={invite.subscription_pricing ? 'green' : undefined}
          title={wrapInviteTitle(invite)}
          titleRight={priceElement}
          subtitleRight={subtitleRight}
          titleRef={(element) => title = element}
          subtitleRef={(element) => subtitle = element}
          mediaRef={(element) => media = element}
        />
      ), middleware);
      const row: InviteRow = {
        container: mounted.element,
        title,
        subtitle,
        media
      };

      if(!invite.expire_date && !invite.pFlags.revoked && !invite.subscription_pricing) {
        delete row.media.dataset.color;
      }

      let onClean: (() => void) | undefined;

      const destroy = (unmount?: boolean) => {
        onClean?.();
        invitesMap.delete(row.container);
        mounted.dispose();
        if(unmount) {
          row.container.remove();
        }
      };

      const update = (newInvite?: ChatInvite) => {
        if(newInvite) {
          invite = cache.invite = newInvite;
        }

        const elements: HTMLElement[] = [];
        const joined = invite.usage || 0;
        const requested = invite.requested || 0;
        const time = getServerTime();
        const expireDate = invite.expire_date;
        const isExpired = expireDate && expireDate <= time;
        const isLimit = !!(joined && invite.usage_limit && joined >= invite.usage_limit);
        const timeLeft = expireDate ? Math.max(0, expireDate - time) : undefined;

        if(invite.pFlags.revoked) {
          elements.push(
            i18n('InviteLink.JoinedRevoked'),
            i18n('ExportedInvitation.Status.Revoked')
          );

          row.media.dataset.color = 'archive';
          if(circle) {
            circle.parentElement?.remove();
            circle = undefined;
          }
          onClean?.();
        } else {
          if(joined) {
            elements.push(i18n('InviteLink.JoinedNew', [joined]));

            if(isLimit) {
              elements.push(i18n('InviteLinks.LimitReached'));
              row.media.dataset.color = 'red';
            } else if(invite.usage_limit) {
              elements.push(i18n('PeopleJoinedRemaining', [invite.usage_limit - joined]));
            } else if(requested) {
              elements.push(i18n('JoinRequests', [requested]));
            }
          } else if(requested) {
            elements.push(i18n('JoinRequests', [requested]));
          } else if(invite.usage_limit && !isExpired) {
            elements.push(i18n('CanJoin', [invite.usage_limit]));
          } else {
            elements.push(i18n(isExpired ? 'InviteLink.JoinedRevoked' : 'Chat.VoiceChat.JoinLink.Participants_ZeroValueHolder'));
          }
        }

        if(!invite.pFlags.revoked && expireDate) {
          if(!isExpired && timeLeft !== undefined) {
            elements.push(i18n('InviteLink.Sticker.TimeLeft', [wrapLeftDuration(timeLeft)]));
          } else {
            row.media.dataset.color = 'red';
            elements.push(i18n('ExportedInvitation.Status.Expired'));
            onClean?.();
          }
        }

        if(!invite.pFlags.revoked && ((expireDate && !isExpired) || (invite.usage_limit && !isLimit))) {
          const limitProgress = invite.usage_limit ? joined / invite.usage_limit : undefined;
          const timeProgress = expireDate && timeLeft !== undefined ? 1 - timeLeft / (expireDate - (invite.start_date || invite.date)) : undefined;
          const progress = Math.max(limitProgress ?? 0, timeProgress ?? 0);

          const color1 = hexToRgb(customProperties.getProperty('green-color'));
          const color2 = hexToRgb(customProperties.getProperty('danger-color'));
          const mixedColor = mixColors(color2, color1, progress);
          const hsla = rgbaToHsla(...mixedColor);
          hsla.s = Math.max(55, hsla.s);
          row.media.style.setProperty('--color', hslaToString(hsla));

          if(circle) {
            totalLength ??= circle.getTotalLength();
            circle.style.strokeDasharray = `${totalLength * (1 - progress)}, ${totalLength}`;

            if(isExpired) {
              const _circle = circle;
              circle = undefined;

              setTimeout(() => {
                _circle.parentElement?.remove();
              }, 400);
            }
          }
        }

        row.subtitle.replaceChildren(...joinElementsWith(elements, ' • '));
      };

      const cache: K = {row, invite, update, destroy};
      invitesMap.set(row.container, cache);

      let circle: SVGCircleElement | undefined, totalLength = 146.70338439941406;
      if((invite.expire_date || invite.usage_limit) && isActiveInvite(invite)) {
        if(invite.expire_date) {
          onClean = () => {
            updateCallbacks.delete(update);
          };
          updateCallbacks.add(update);
          middleware.onDestroy(onClean);
        }

        row.media.insertAdjacentHTML('beforeend', `
          <svg class="usernames-username-icon-svg" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 51 51">
            <circle class="usernames-username-icon-circle" cx="25.5" cy="25.5" r="23.5"/>
          </svg>
        `);

        circle = (row.media.lastElementChild?.firstElementChild as SVGCircleElement | null | undefined) ?? undefined;
      }

      update();

      return row;
    };

    const onRevokedLinksUpdate = () => {
      revokedLinks.classList.toggle('hide', !revokedLinksContent.childElementCount);
    };

    const appendInvites = (revoked: boolean, invites: ChatInvite[] | undefined) => {
      if(!invites?.length) {
        return;
      }

      (revoked ? revokedLinksContent : additionalLinksContent).append(...invites.map((invite) => createInviteRow(invite).container));
      if(revoked) {
        onRevokedLinksUpdate();
      }
    };

    const watchActiveLinksEnd = () => {
      const end = document.createElement('div');
      additionalLinksContent.after(end);
      let loading = false;
      const observer = new IntersectionObserver((entries) => {
        if(loading || !lastItem(entries)?.isIntersecting) {
          return;
        }

        loading = true;
        invitesLoader.loadMore(false).then((invites) => {
          loading = false;
          if(!middleware()) {
            return;
          }

          appendInvites(false, invites);
          observer.unobserve(end);
          if(invitesLoader.isEnd(false)) {
            observer.disconnect();
            end.remove();
          } else {
            // Reobserve the sentinel so a short page that leaves it in range can trigger another load without a scroll.
            observer.observe(end);
          }
        }, () => {
          loading = false;
        });
      }, {root: tab.scrollable.container, rootMargin: `0px 0px ${tab.scrollable.onScrollOffset}px`});
      observer.observe(end);
      middleware.onDestroy(() => observer.disconnect());
    };

    const getPrimaryInvite = async(invites: ChatInvite[]): Promise<ChatInvite | undefined> => {
      if(adminId) {
        return invites[0];
      }

      if(usernames.length || chatFull._ === 'communityFull') {
        return;
      }

      if(chatFull.exported_invite) {
        return chatFull.exported_invite as ChatInvite;
      }

      try {
        await tab.managers.appProfileManager.getChatInviteLink(chatId);
        const updatedFull = await tab.managers.appProfileManager.getChatFull(chatId);
        return updatedFull._ === 'communityFull' ? undefined : updatedFull.exported_invite as ChatInvite;
      } catch(err) {
        toastError(err as ApiError, 'primary invite link error', tab.managers);
      }
    };

    const loadLinksPromise = Promise.all([p.invites, p.invitesRevoked]).then(async([chatInvites, chatInvitesRevoked]) => {
      primaryInvite = await getPrimaryInvite(chatInvites.invites as ChatInvite[]);
      if(!middleware()) {
        return;
      }

      const mainInvite = primaryInvite || usernames[0];
      if(mainInvite) {
        inviteLink.setChatInvite(mainInvite);
      }
      invitesLoader.remember(primaryInvite?.link);

      appendInvites(false, invitesLoader.takePage(false, chatInvites));
      appendInvites(true, invitesLoader.takePage(true, chatInvitesRevoked));
      onRevokedLinksUpdate();

      if(!invitesLoader.isEnd(false)) {
        watchActiveLinksEnd();
      }

      if(!invitesLoader.isEnd(true)) {
        new ScrollableLoader({
          scrollable: tab.scrollable,
          getPromise: async() => {
            const invites = await invitesLoader.loadMore(true);
            if(!middleware()) {
              return true;
            }

            appendInvites(true, invites);
            return invitesLoader.isEnd(true);
          }
        });
      }

      const update = () => {
        updateCallbacks.forEach((cb) => cb());
      };

      const updateInterval = setInterval(update, 1000);
      middleware.onDestroy(() => {
        invitesMap.forEach(({destroy}) => destroy());
        clearInterval(updateInterval);
      });
      tab.listenerSetter.add(rootScope)('theme_changed', () => {
        invitesMap.forEach(({update}) => update());
      });
    });

    if(loadAnimationPromise) {
      loadPromises.push(loadAnimationPromise);
    }
    loadPromises.push(loadLinksPromise);
    await Promise.all(loadPromises);
  })());

  return null;
};

export default ChatInviteLinks;
