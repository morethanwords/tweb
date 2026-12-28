import {Accessor, createMemo, createSignal, onCleanup, Show} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {Transition} from 'solid-transition-group';
import {getOverlayRoot} from '@helpers/appWindow';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import createMiddleware from '@helpers/solid/createMiddleware';
import {Dialog, TextWithEntities} from '@layer';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {MyDialogFilter} from '@lib/storages/filters';
import {IconTsx} from '@components/iconTsx';
import extractEmojiFromFilterTitle from '@components/sidebarLeft/foldersSidebarContent/extractEmojiFromFilterTitle';
import FolderAnimatedIcon from '@components/sidebarLeft/foldersSidebarContent/folderAnimatedIcon';
import {getIconForFilter} from '@components/sidebarLeft/foldersSidebarContent/utils';
import {toast} from '@components/toast';
import showTooltip from '@components/tooltip';
import wrapFolderTitle from '@components/wrappers/folderTitle';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import showFolderError from '@components/showFolderError';
import styles from '@components/searchableDropdownMenu/styles.module.scss';
import {addToFilter, highlightTextNodes, log, removeFromFilter, wrapFolderTitleInSpan} from '@components/addToFolderDropdownMenu/utils';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {AppManagers} from '@lib/managers';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';


type CreateButtonMenuIconArgs = {
  filter: MyDialogFilter;
  isChecked: Accessor<boolean>;
  docId?: DocId;
  emoji?: string;
}

export const createButtonMenuIcon = ({filter, isChecked, docId, emoji}: CreateButtonMenuIconArgs) => {
  const [failedToFetchIcon, setFailedToFetchIcon] = createSignal(false);

  return (
    <span class={`btn-menu-item-icon ${styles.ItemIcon}`}>
      <Show
        when={(docId || emoji) && !failedToFetchIcon()}
        fallback={<IconTsx icon={getIconForFilter(filter)} />}
      >
        <FolderAnimatedIcon
          managers={rootScope.managers}
          color='primary-text-color'
          docId={docId}
          emoji={emoji}
          size={20}
          onFail={() => setFailedToFetchIcon(true)}
          dontAnimate={filter.pFlags?.title_noanimate}
        />
      </Show>
      <Transition name='t-zoom'>
        <Show when={isChecked()}>
          <span class={styles.ItemIconCheck}>
            <IconTsx icon='check' />
          </span>
        </Show>
      </Transition>
    </span>
  ) as HTMLSpanElement
};


type CreateFolderItemsArgs = {
  filters: Accessor<MyDialogFilter[]>;
  currentFilter: Accessor<number>;
  isInFilter: (filter: MyDialogFilter) => boolean;
  onToggle: (filter: MyDialogFilter) => void;
};

export const createFolderItems = ({filters, isInFilter, onToggle, currentFilter}: CreateFolderItemsArgs) => createMemo(() => {
  const middleware = createMiddleware();
  log.debug('creating folder items');

  onCleanup(() => {
    log.debug('destroying folder items middleware');
    middleware.destroy();
  });

  return filters().map((filter) => {
    const extractedTitle = extractEmojiFromFilterTitle(filter.title);
    const {span, charSpansGroups, rtl} = wrapFolderTitleInSpan(extractedTitle.text, middleware.get());
    const checked = () => isInFilter(filter);
    return {
      label: span,
      icon: createButtonMenuIcon({filter, isChecked: checked, docId: extractedTitle.docId, emoji: extractedTitle.emoji}),
      checked,
      select: () => onToggle(filter),
      keepOpenOnShift: () => currentFilter() !== filter.id,
      highlight: (indices: number[]) => highlightTextNodes(charSpansGroups, indices, rtl)
    };
  });
});


async function showToggledToast(title: TextWithEntities, peerIds: PeerId[], added: boolean, managers: AppManagers) {
  const chat = peerIds.length > 1 ? i18n('Chats', [peerIds.length]) : await wrapPeerTitle({peerId: peerIds[0], dialog: true});
  if(isSessionLeaving(getManagersSession(managers))) return;

  const middlewareHelper = getMiddleware();
  const folder = wrapFolderTitle(title, middlewareHelper.get(), true, {textColor: 'white'});
  toast(
    i18n(added ? 'AddToFolder.Added' : 'AddToFolder.Removed', [chat, folder]),
    () => middlewareHelper.destroy(),
    undefined,
    // with Shift held the menu stays for more folders: the next one must not take a press to put the toast away first
    getOverlayRoot()
  );
}

type UseToggleDialogInFilterArgs = {
  dialogs: Accessor<Dialog.dialog[]>;
  isInFilter: (filter: MyDialogFilter) => boolean;
  onNewDialogs: (dialogs: Dialog.dialog[]) => void;
};

export const useToggleDialogInFilter = ({dialogs, onNewDialogs, isInFilter}: UseToggleDialogInFilterArgs) => {
  let hasRequestInProgress = false;

  return async(filter: MyDialogFilter) => {
    const managers = bindManagersToSession(rootScope.managers);
    if(hasRequestInProgress || !filter) return;

    const peerIds = dialogs().map((dialog) => dialog.peerId!);
    if(!peerIds.length) return;

    const unwrapped = unwrap(filter);

    hasRequestInProgress = true;

    try {
      // a chat that is there by the folder's rules stays under them: named in it, it would no longer leave once read or muted
      const missing = peerIds.filter((_, idx) => !getDialogIndex(dialogs()[idx], getDialogIndexKey(unwrapped.localId)));
      const adding = !isInFilter(filter);
      await (adding ? addToFilter(unwrapped, ...missing) : removeFromFilter(unwrapped, ...peerIds));
      await showToggledToast(unwrapped.title, adding ? missing : peerIds, adding, managers);
      const newDialogs = await Promise.all(peerIds.map((peerId) => managers.dialogsStorage.getAnyDialog(peerId)));
      if(!newDialogs.every((dialog): dialog is Dialog.dialog => !!dialog && isDialog(dialog))) return;
      onNewDialogs(newDialogs);
    } catch(err) {
      showFolderError(err as ApiError, 'toggle dialogs in folder error', managers);
    } finally {
      hasRequestInProgress = false;
    }
  }
};


type UseTooltipHintArgs = {
  pivot: Accessor<HTMLElement>;
};

export const useTooltipHint = ({pivot}: UseTooltipHintArgs) => {
  let closeTooltip: (() => void) | undefined = noop;

  setTimeout(() => {
    closeTooltip = undefined;
  }, 200);

  onCleanup(() => {
    closeTooltip?.();
  });

  const showHint = () => {
    if(closeTooltip) return;
    closeTooltip = showTooltip({
      element: pivot(),
      vertical: 'top',
      textElement: i18n('AddToFolderTip'),
      lighter: true,
      auto: true,
      useOverlay: false,
      onClose: () => {
        closeTooltip = undefined;
      }
    }).close;
  };

  const closeAndDisableTooltip = () => {
    closeTooltip?.();
    closeTooltip = noop;
  };

  return {
    showHint,
    closeAndDisableTooltip
  }
};
