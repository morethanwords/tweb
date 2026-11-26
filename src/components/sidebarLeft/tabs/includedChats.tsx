import {Component, onCleanup, onMount} from 'solid-js';
import type {MyDialogFilter} from '@lib/storages/filters';
import AppSelectPeers from '@components/appSelectPeers';
import ButtonIcon from '@components/buttonIcon';
import Button from '@components/button';
import {i18n, LangPackKey, join} from '@lib/langPack';
import copy from '@helpers/object/copy';
import partition from '@helpers/array/partition';
import applyFolderChatsChoice from '@components/sidebarLeft/tabs/includedChatsChoice';
import {REAL_FOLDERS} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import Section from '@components/section';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import {DialogFilter} from '@layer';
import showLimitPopup from '@components/popups/limit';
import wrapFolderTitle from '@components/wrappers/folderTitle';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import type {AppIncludedChatsTab} from '@components/solidJsTabs/tabs';
import type {Middleware} from '@helpers/middleware';

const IncludedChats: Component = () => {
  const [tab] = useSuperTab<typeof AppIncludedChatsTab>();
  const promiseCollector = usePromiseCollector();

  const {type, onSetFilter} = tab.payload;
  const originalFilter = tab.payload.filter;
  const filter = copy(originalFilter);

  let confirmBtn: HTMLElement;
  let selector: AppSelectPeers;
  let limit: number;
  // * the chat types the picker offers, by their flags - a shared folder has none
  let details: {[flag: string]: {ico: Icon, icoFilled?: Icon, text: LangPackKey}};
  const dialogsByFilters: Map<MyDialogFilter, Set<PeerId>> = new Map();

  const getSubtitleForElement = async(peerId: PeerId, middleware: Middleware) => {
    const titles = await Promise.all([...dialogsByFilters.entries()].map(async([filter, dialogs]) => {
      if(!dialogs.has(peerId)) return;
      const span = document.createElement('span');
      span.append(await wrapFolderTitle(filter.title, middleware));
      return span;
    }));
    const subtitle = document.createDocumentFragment();
    subtitle.append(...join(titles.filter(Boolean), false));
    return subtitle;
  };

  const onSelectChange = (length: number) => {
    if(type === 'included') {
      confirmBtn.style.display = length ? '' : 'none';
    }
  };

  const buildSelector = () => {
    confirmBtn.style.display = type === 'excluded' ? '' : 'none';
    // title is set by the scaffold (function of payload.type)

    if(filter._ === 'dialogFilterChatlist') {
      details = {};
    } else if(type === 'excluded') {
      details = {
        exclude_muted: {ico: 'mute', text: 'ChatList.Filter.MutedChats'},
        exclude_archived: {ico: 'archive', icoFilled: 'archive_filled', text: 'ChatList.Filter.Archive'},
        exclude_read: {ico: 'readchats', text: 'ChatList.Filter.ReadChats'}
      };
    } else {
      details = {
        contacts: {ico: 'newprivate', icoFilled: 'newprivate_filled', text: 'ChatList.Filter.Contacts'},
        non_contacts: {ico: 'noncontacts', text: 'ChatList.Filter.NonContacts'},
        groups: {ico: 'group', icoFilled: 'group_filled', text: 'ChatList.Filter.Groups'},
        broadcasts: {ico: 'newchannel', icoFilled: 'channel_filled', text: 'ChatList.Filter.Channels'},
        bots: {ico: 'bots', icoFilled: 'bot_filled', text: 'ChatList.Filter.Bots'}
      };
    }

    selector = new AppSelectPeers({
      middleware: tab.middlewareHelper.get(),
      appendTo: tab.container,
      onChange: onSelectChange,
      peerType: ['dialogs'],
      getSubtitleForElement,
      placeholder: 'Search',
      sectionNameLangPackKey: 'FilterChats',
      managers: tab.managers
    });

    const categoryButtons = Object.keys(details).map((key) => {
      const button = Button('btn-primary btn-transparent folder-category-button', {icon: details[key].ico, text: details[key].text});
      button.dataset.peerId = key;
      button.append(selector.checkbox());
      return button;
    });

    let categoriesContent!: HTMLElement;
    const categoriesSection = unwrapSolidElement(
      <Section
        class="folder-categories"
        noDelimiter
        name="FilterChatTypes"
        contentProps={{ref: (element) => categoriesContent = element}}
      >
        {categoryButtons}
      </Section>
    ) as HTMLElement;

    const selectedPeers = (type === 'included' ? filter.includePeerIds : (filter as DialogFilter.dialogFilter).excludePeerIds).slice();

    selector.selected = new Set(selectedPeers);

    let addedInitial = false;
    const _add = selector.add.bind(selector);
    selector.add = ({key, title, scroll}) => {
      const d = details[key];
      // * the chat types chosen are not chats, and the limit is of chats
      const chatsCount = selector.getSelected().filter((key) => key.isPeerId()).length;
      if(chatsCount >= limit && addedInitial && !d) {
        showLimitPopup('folderPeers');
        return false;
      }

      const ret = _add({
        key,
        title: d ? i18n(d.text) : undefined,
        scroll,
        fallbackIcon: d ? d.icoFilled || d.ico : undefined
      });
      return ret;
    };

    selector.scrollable.append(
      ...(categoryButtons.length ? [categoriesSection] : []),
      selector.scrollable.container.lastElementChild
    );

    selector.addInitial(selectedPeers);
    addedInitial = true;

    const pFlags = (filter as DialogFilter.dialogFilter).pFlags;
    if(pFlags) for(const flag in pFlags) {
      if(details.hasOwnProperty(flag) && !!pFlags[flag as keyof typeof pFlags]) {
        simulateClickEvent(categoriesContent.querySelector(`[data-peer-id="${flag}"]`) as HTMLElement);
      }
    }
  };

  onMount(() => {
    tab.content.remove();
    tab.container.classList.add('included-chatlist-container');
    confirmBtn = ButtonIcon('check btn-confirm blue', {noRipple: true, ariaLabel: 'Save'});
    confirmBtn.style.display = 'none';

    tab.header.append(confirmBtn);

    attachClickEvent(confirmBtn, async() => {
      const [peerKeys, flagKeys] = partition(selector.getSelected(), (key) => key.isPeerId());
      const peerIds = peerKeys.map((key) => key.toPeerId());
      applyFolderChatsChoice({
        filter,
        side: type,
        offeredFlags: Object.keys(details),
        chosenFlags: flagKeys as string[],
        peerIds,
        inputPeers: await Promise.all(peerIds.map((peerId) => tab.managers.appPeersManager.getInputPeerById(peerId))),
        myId: rootScope.myId
      });

      onSetFilter(filter);
      tab.close();
    }, {listenerSetter: tab.listenerSetter});

    const onAppConfig = (appConfig: MTAppConfig) => {
      limit = rootScope.premium ? appConfig.dialog_filters_chats_limit_premium : appConfig.dialog_filters_chats_limit_default;
    };

    tab.listenerSetter.add(rootScope)('app_config', onAppConfig);

    promiseCollector.collect((async() => {
      await Promise.all([
        tab.managers.appUsersManager.getContacts(),
        tab.managers.filtersStorage.getDialogFilters().then(async(filters) => {
          await Promise.all(filters.filter((filter) => !REAL_FOLDERS.has(filter.id)).map(async(filter) => {
            const dialogs = await tab.managers.dialogsStorage.getFolderDialogs(filter.id);
            const peerIds = dialogs.map((d) => d.peerId);
            dialogsByFilters.set(filter, new Set(peerIds));
          }));
        }),

        tab.managers.apiManager.getAppConfig().then((appConfig) => {
          onAppConfig(appConfig);
        })
      ]);

      buildSelector();
    })());
  });

  onCleanup(() => {
    if(selector) {
      selector.container.remove();
      selector = null;
    }
  });

  return null;
};

export default IncludedChats;
