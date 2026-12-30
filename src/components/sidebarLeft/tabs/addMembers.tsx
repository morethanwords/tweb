import AppSelectPeers from '@components/appSelectPeers';
import {setButtonLoader} from '@components/putPreloader';
import ButtonCorner from '@components/buttonCorner';
import Button from '@components/button';
import Section from '@components/section';
import createInviteViaLinkRow from '@components/groupCall/inviteViaLinkRow';
import {wrapAsyncClickHandler} from '@helpers/wrapAsyncClickHandler';
import focusNewChatField from '@components/sidebarLeft/tabs/focusNewChatField';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import {i18n} from '@lib/langPack';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppAddMembersTab} from '@components/solidJsTabs/tabs';
import type {AppAddMembersExtraCategory} from '@components/solidJsTabs/tabs';

type AppAddMembersTabClass = typeof AppAddMembersTab;

const AddMembersTab = () => {
  const [tab] = useSuperTab<AppAddMembersTabClass>();
  const {
    type,
    placeholder,
    takeOut,
    skippable,
    selectedPeerIds,
    selectedExtras,
    extraCategories,
    extraCategoriesSectionLangKey,
    peersSectionLangKey,
    peerType,
    channelParticipantsPeerId,
    peerLoader,
    exceptSelf,
    lockedPeerIds,
    filterPeerTypeBy,
    limit,
    limitCallback,
    onInviteViaLink
  } = tab.payload;

  tab.container.classList.add('add-members-container');

  const nextBtn = ButtonCorner({icon: 'arrow_next', ariaLabel: 'Next'});
  tab.content.append(nextBtn);
  tab.scrollable.container.remove();

  nextBtn.addEventListener('click', () => {
    const all = selector.getSelected();
    const peerIds: PeerId[] = [];
    const extras = new Set<string>();
    for(const sel of all) {
      if(sel.isPeerId()) peerIds.push(sel.toPeerId());
      else extras.add(sel as string);
    }
    const result = takeOut?.(peerIds, extras);

    if(skippable && !(result instanceof Promise)) {
      tab.close();
    } else if(result instanceof Promise) {
      attachToPromise(result);
    } else if(result === undefined) {
      tab.close();
    }
  });

  const isPrivacy = type === 'privacy';
  const selector = new AppSelectPeers({
    middleware: tab.middlewareHelper.get(),
    appendTo: tab.content,
    onChange: skippable ? undefined : (length) => {
      nextBtn.classList.toggle('is-visible', !!length);
    },
    peerType: peerType || [peerLoader ?
      'custom' :
      (
        channelParticipantsPeerId ?
          'channelParticipants' :
          (isPrivacy ? 'dialogs' : 'contacts')
      )],
    peerId: channelParticipantsPeerId,
    getMoreCustom: peerLoader,
    placeholder,
    sectionNameLangPackKey: peersSectionLangKey,
    exceptSelf: exceptSelf ??
      (isPrivacy || !!channelParticipantsPeerId || !!peerLoader),
    lockedPeerIds,
    filterPeerTypeBy: filterPeerTypeBy ??
      (isPrivacy ? ['isAnyGroup', 'isUser'] : undefined),
    managers: tab.managers,
    design: isPrivacy ? 'round' : 'square',
    checkboxSide: isPrivacy ? 'right' : 'left'
  });

  if(limit) {
    const add = selector.add.bind(selector);
    selector.add = (options) => {
      const selectedPeersCount = [...selector.selected].filter((key) => typeof(key) !== 'string').length;
      if(typeof(options.key) !== 'string' && !selector.selected.has(options.key) && selectedPeersCount >= limit) {
        limitCallback?.();
        return false;
      }

      return add(options);
    };
  }

  if(extraCategories?.length) {
    const categoriesByKey = new Map<string, AppAddMembersExtraCategory>(
      extraCategories.map((c) => [c.key, c])
    );

    const categoryButtons = extraCategories.map((cat) => {
      const button = Button('btn-primary btn-transparent folder-category-button', {icon: cat.icon, text: cat.text});
      button.dataset.peerId = cat.key;
      button.append(selector.checkbox());
      return button;
    });

    const categoriesSection = unwrapSolidElement(
      <Section
        class="folder-categories"
        noDelimiter
        name={extraCategoriesSectionLangKey}
      >
        {categoryButtons}
      </Section>
    ) as HTMLElement;

    const _add = selector.add.bind(selector);
    selector.add = ({key, title, scroll, fireOnChange, fallbackIcon}) => {
      const cat = typeof key === 'string' ? categoriesByKey.get(key) : undefined;
      return _add({
        key,
        title: cat ? i18n(cat.text) : title,
        scroll,
        fireOnChange,
        fallbackIcon: cat ? cat.icon : fallbackIcon
      });
    };

    const lastChild = selector.scrollable.container.lastElementChild;
    if(lastChild) {
      selector.scrollable.append(categoriesSection, lastChild);
    } else {
      selector.scrollable.append(categoriesSection);
    }
  }

  if(onInviteViaLink) {
    const row = createInviteViaLinkRow({
      middleware: tab.middlewareHelper.get(),
      onClick: wrapAsyncClickHandler(onInviteViaLink)
    });
    // a section of its own: the list's is hidden while it has no one to show
    const section = unwrapSolidElement(<Section noDelimiter>{row}</Section>) as HTMLElement;
    selector.scrollable.container.lastElementChild?.before(section);
    selector.onSearchChange = (query) => section.classList.toggle('hide', !!query);
  }

  const initialPeerIds = selectedPeerIds || [];
  const initialExtras = selectedExtras ? [...selectedExtras] : [];
  const initialAll = [...initialExtras, ...initialPeerIds];
  if(initialAll.length) {
    selector.addInitial(initialAll);
  }

  nextBtn.disabled = false;
  nextBtn.classList.toggle('is-visible', skippable);

  function attachToPromise(promise: Promise<any>) {
    const removeLoader = setButtonLoader(nextBtn, 'arrow_next');
    promise.then((result) => {
      if(result === false) {
        removeLoader();
        return;
      }

      tab.close();
    }, () => {
      removeLoader();
    });
  }

  tab.payload.attachToPromise = attachToPromise;

  if(type === 'chat') focusNewChatField(tab, selector.input);

  return <></>;
};

export default AddMembersTab;
