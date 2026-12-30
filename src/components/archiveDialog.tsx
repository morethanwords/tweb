import lastItem from '@helpers/array/lastItem';
import Modes from '@config/modes';
import {linkKeyDown} from '@helpers/solid/buttonKeyDown';
import ListenerSetter from '@helpers/listenerSetter';
import formatNumber from '@helpers/number/formatNumber';
import {I18nTsx} from '@helpers/solid/i18n';
import {Dialog} from '@layer';
import {StoriesSegments} from '@lib/appManagers/appStoriesManager';
import {FOLDER_ID_ARCHIVE} from '@lib/appManagers/constants';
import getDialogIndex from '@lib/appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@lib/appManagers/utils/dialogs/getDialogIndexKey';
import {isDialog} from '@lib/appManagers/utils/dialogs/isDialog';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {AckedResult} from '@lib/superMessagePort';
import {useAppSettings} from '@stores/appSettings';
import {
  useCollapsedCommunityDialogsKey
} from '@stores/communities';
import {usePeers} from '@stores/peers';
import {Accessor, createComputed, createEffect, createMemo, createResource, createRoot, createSignal, For, onCleanup, Ref, Setter, Show} from 'solid-js';
import {createStore, unwrap} from 'solid-js/store';
import getLinkedCommunityId from '@appManagers/utils/communities/getLinkedCommunityId';
import isCollapsedCommunity from '@appManagers/utils/communities/isCollapsedCommunity';
import styles from './archiveDialog.module.scss';
import Badge from './badge';
import {IconTsx} from './iconTsx';
import {createStoriesStore, hasUnseenStories, StoriesContextValue} from './stories/store';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import isArchivedDialog from '@appManagers/utils/dialogs/isArchivedDialog';


const limit = 10;
const limitSymbols = 20;

type ArchiveDialogProps = {
  state: DisposableArchiveDialogState['state'];
};

type Controls = {
  openStory: () => void;
};

export const archiveDialogTagName = 'archive-dialog';

const ArchiveDialog = defineSolidElement({
  name: archiveDialogTagName,
  component: (props: PassedProps<ArchiveDialogProps>, _, controls: Controls) => {
    props.element.classList.add('row', 'no-wrap', 'row-with-padding', 'row-clickable', 'hover-effect', 'chatlist-chat', 'chatlist-chat-bigger', 'row-big');

    // A link, not a button: a button would cost the row its Space key, which in a list belongs to the scroll. The click this
    // raises carries `detail === 0`, which the list's own handler reads as a keyboard activation
    props.element.setAttribute('role', 'link');
    if(Modes.a11y) props.element.tabIndex = 0;
    const onKeyDown = (e: KeyboardEvent) => linkKeyDown(e, props.element);
    props.element.addEventListener('keydown', onKeyDown);
    onCleanup(() => props.element.removeEventListener('keydown', onKeyDown));

    const [openStoriesTarget, setOpenStoriesTarget] = createSignal<HTMLElement>();

    const sortedDialogs = createMemo(() => props.state.sortedDialogs().slice(0, limit));
    const totalUnreadCount = () => props.state.totalUnreadCount();
    const storyCount = createMemo(() => {
      if(sortedDialogs().length) return;
      const segments = props.state.segments();
      if(!segments?.length) return;

      const unseen = segments.filter(({type}) => type !== 'read').length;
      return {unseen, total: segments.length};
    });

    // Note: we cannot use createStore on dialogs, because it requires reacting to the whole object change and then sending it into
    // the shared worker thread to compute whether it is unread or not
    const [cachedDialogUnread, setCachedDialogUnread] = createStore<Record<PeerId, boolean>>({});

    controls.openStory = () => {
      props.state.openArchiveStories(openStoriesTarget());
    };

    return (
      <>
        <ArchiveAvatar
          storiesSegments={props.state.segments()}
          ref={setOpenStoriesTarget}
        />
        <div class="row-row row-title-row">
          <I18nTsx class={styles.Title} key="ArchivedChats" />
        </div>
        <div class="row-row row-subtitle-row">
          <div class={styles.Subtitle}>
            <Show when={storyCount()}>
              {(count) => (
                <I18nTsx
                  key={count().unseen ? 'Archive.NewStoriesCount' : 'StoriesCount'}
                  args={[String(count().unseen || count().total)]}
                />
              )}
            </Show>
            <For each={sortedDialogs()}>
              {(dialog, index) => (
                <>
                  <PeerTitleItem
                    dialog={dialog}
                    cachedIsUnread={cachedDialogUnread[dialog.peerId!]}
                    onIsUnreadChange={isUnread => setCachedDialogUnread(dialog.peerId!, isUnread)}
                  />
                  {index() !== sortedDialogs().length - 1 && ', '}
                </>
              )}
            </For>
          </div>
          <Show when={totalUnreadCount() > 0}>
            <Badge
              class={styles.UnreadBadge}
              tag="span"
              size={22}
              color="gray"
              count={totalUnreadCount()}
              format={(count) => formatNumber(count, 1)}
            />
          </Show>
        </div>
      </>
    );
  }
});

type CreateArchiveDialogStateArgs = {
  onHasArchiveDialogChanged: (hasDialogs: boolean) => void;
};

export type DisposableArchiveDialogState = ReturnType<typeof createArchiveDialogState>;

export const createArchiveDialogState = ({onHasArchiveDialogChanged}: CreateArchiveDialogStateArgs) => createRoot((dispose) => {
  const state = useArchivedDialogsState();

  const [appSettings] = useAppSettings();

  const hasArchiveDialog = createMemo(() => appSettings.showArchiveInChatList && (
    state.sortedDialogs().length > 0 || !!state.segments()?.length
  ));

  createEffect(() => {
    if(!state.isReady()) return;
    onHasArchiveDialogChanged(hasArchiveDialog());
  });

  return {
    state,
    hasArchiveDialog,
    dispose
  };
});

function useArchivedDialogsState() {
  const {rootScope} = useHotReloadGuard();
  const peers = usePeers();

  let initialPromise: Promise<AckedResult<unknown>>;

  const fetchDialogs = async() => {
    const typedPromise = rootScope.managers.acknowledged.dialogsStorage.getDialogs({
      filterId: FOLDER_ID_ARCHIVE,
      limit
    });

    initialPromise = typedPromise;

    const ackedResult = await typedPromise;
    return ackedResult.result;
  };

  const [canFetch, setCanFetch] = createSignal(false);

  const [fetchedDialogs, {refetch}] = createResource(canFetch, () => fetchDialogs());
  const [dialogs, setDialogs] = createSignal<Dialog.dialog[]>([]);

  const isReady = createMemo(() => fetchedDialogs.state === 'ready');
  const fetchedDialogsLength = createMemo(() => fetchedDialogs.state === 'ready' ? fetchedDialogs().dialogs.length : 0);
  const isEnd = createMemo(() => fetchedDialogs.state === 'ready' && fetchedDialogs().isEnd);

  const sortedDialogs = createMemo(() => dialogs()
  .filter((dialog) => {
    const communityId = dialog.peerId !== undefined ? getLinkedCommunityId(peers[dialog.peerId]) : undefined;
    return communityId === undefined || !isCollapsedCommunity(peers[communityId.toPeerId(true)]);
  })
  .sort((a, b) => (getArchivedDialogIndex(b) ?? 0) - (getArchivedDialogIndex(a) ?? 0)));

  createComputed(() => {
    if(fetchedDialogs.state === 'ready') {
      setDialogs(fetchedDialogs().dialogs.filter(d => isDialog(d)));
    }
  });

  useDialogEvents({
    sortedDialogs,
    setDialogs,
    isEnd
  });

  createEffect(() => {
    if(
      isReady() &&
      !isEnd() &&
      dialogs().length < fetchedDialogsLength() &&
      dialogs().length < limit
    ) {
      refetch();
    }
  });

  function ensureHydrated() {
    if(canFetch()) return;

    setCanFetch(true);

    return initialPromise;
  }

  const storiesContext = createStoriesStore({archive: true});

  return {
    totalUnreadCount: useTotalUnreadCount(),
    segments: useStoriesSegments(storiesContext),
    openArchiveStories: useOpenArchiveStories(storiesContext),
    ensureHydrated,
    isReady,
    sortedDialogs
  };
}

const getArchivedDialogIndex = (dialog: Dialog.dialog) => getDialogIndex(dialog, getDialogIndexKey(FOLDER_ID_ARCHIVE));

type UseDialogEventsArgs = {
  sortedDialogs: Accessor<Dialog.dialog[]>;
  setDialogs: Setter<Dialog.dialog[]>;
  isEnd: Accessor<boolean>;
};

function useDialogEvents({sortedDialogs, setDialogs, isEnd}: UseDialogEventsArgs) {
  const {rootScope} = useHotReloadGuard();

  const listenerSetter = new ListenerSetter;

  const canKeepDialog = (dialog: Dialog.dialog) => {
    if(!isArchivedDialog(dialog)) return false;

    const last = lastItem(sortedDialogs());
    if(!last) return true;

    const bottomIndex = getArchivedDialogIndex(last);
    const dialogIndex = getArchivedDialogIndex(dialog);

    return (dialogIndex !== undefined && bottomIndex !== undefined && dialogIndex >= bottomIndex) || isEnd();
  };

  const addDialog = (dialog: Dialog.dialog) => setDialogs(prev => [
    ...prev.filter(d => d.peerId !== dialog.peerId),
    dialog
  ]);

  const removeDialog = (dialog: Dialog.dialog) => setDialogs(prev => prev.filter(d => d.peerId !== dialog.peerId));

  const updateDialog = (dialog: Dialog.dialog) => {
    if(canKeepDialog(dialog)) {
      addDialog(dialog);
    } else {
      removeDialog(dialog);
    }
  };

  listenerSetter.add(rootScope)('dialog_flush', ({dialog}) => {
    if(!dialog) return;
    updateDialog(dialog);
  });

  listenerSetter.add(rootScope)('dialogs_multiupdate', (dialogs) => {
    for(const [, {dialog}] of dialogs) {
      if(!dialog || !isDialog(dialog)) continue;
      updateDialog(dialog);
    }
  });

  listenerSetter.add(rootScope)('dialog_drop', (dialog) => {
    if(!isDialog(dialog)) return;
    removeDialog(dialog);
  });

  listenerSetter.add(rootScope)('dialog_unread', ({dialog}) => {
    if(!isDialog(dialog)) return;
    updateDialog(dialog);
  });

  listenerSetter.add(rootScope)('dialog_draft', ({dialog, drop}) => {
    if(!isDialog(dialog)) return;

    if(drop) {
      removeDialog(dialog);
    } else {
      updateDialog(dialog);
    }
  });

  onCleanup(() => {
    listenerSetter.removeAll();
  });
}

function useTotalUnreadCount() {
  const {rootScope} = useHotReloadGuard();
  const projectionKey = useCollapsedCommunityDialogsKey();
  const [totalUnreadCount, {refetch}] = createResource(
    projectionKey,
    () => rootScope.managers.dialogsStorage
    .getFolderUnreadCount(FOLDER_ID_ARCHIVE, true)
    .then((result) => result.unreadCount),
    {initialValue: 0}
  );

  const listenerSetter = new ListenerSetter;

  listenerSetter.add(rootScope)('folder_unread', (folder) => {
    if(folder.id === FOLDER_ID_ARCHIVE) {
      void refetch();
    }
  });

  onCleanup(() => {
    listenerSetter.removeAll();
  });

  return totalUnreadCount;
}

function useStoriesSegments(storiesContextValue: StoriesContextValue) {
  const {rootScope} = useHotReloadGuard();

  const [stories] = storiesContextValue;
  const storiesPeerIds = createMemo(() => stories.peers?.map(peer => peer.peerId));

  const [storiesSegments, setStoriesSegments] = createSignal<StoriesSegments>();

  const fetchStoriesSegmentsByPeerIds = (peerIds: PeerId[]) => rootScope.managers.appStoriesManager.getPeersStoriesSegments(peerIds);

  const [storiesSegmentsByPeerIds, {refetch}] = createResource(
    storiesPeerIds,
    fetchStoriesSegmentsByPeerIds
  );

  const listenerSetter = new ListenerSetter;

  listenerSetter.add(rootScope)('peer_stories', refetchStoriesSegments);
  listenerSetter.add(rootScope)('stories_read', refetchStoriesSegments);
  listenerSetter.add(rootScope)('story_deleted', refetchStoriesSegments);
  listenerSetter.add(rootScope)('story_expired', refetchStoriesSegments);
  listenerSetter.add(rootScope)('story_new', refetchStoriesSegments);
  listenerSetter.add(rootScope)('story_update', refetchStoriesSegments);

  function refetchStoriesSegments({peerId}: {peerId: PeerId}) {
    if(!storiesPeerIds()?.includes(peerId)) return;
    refetch();
  }

  onCleanup(() => {
    listenerSetter.removeAll();
  });

  createComputed(() => {
    if(storiesSegmentsByPeerIds.state !== 'ready') return;

    if(!storiesSegmentsByPeerIds()?.length) {
      setStoriesSegments(undefined);
      return;
    }

    const newStoriesSegments: StoriesSegments = [];
    for(const {segments} of storiesSegmentsByPeerIds()) {
      const segment =
        segments?.find(segment => segment.type === 'close') ||
        segments?.find(segment => segment.type === 'unread') ||
        segments?.[0];

      if(segment) {
        newStoriesSegments.push({
          ...segment,
          length: 1
        });
      }
    }

    setStoriesSegments(newStoriesSegments.length ? newStoriesSegments : undefined);
  });

  return storiesSegments;
}

export function useOpenArchiveStories(storiesContextValue: StoriesContextValue) {
  const [stories] = storiesContextValue;
  const [viewerTarget, setViewerTarget] = createSignal<HTMLElement>();

  const canOpenStories = createMemo(() => stories.ready && stories.peers.length > 0);

  // * from unseen stories the viewer goes through the unseen ones alone, as from the list
  const cloneShownPeers = () => {
    const peers = unwrap(stories.peers);
    return structuredClone(hasUnseenStories(peers[0]) ? peers.filter(hasUnseenStories) : peers);
  };

  createEffect(() => {
    const target = viewerTarget();
    if(!target) return;

    const onExit = () => {
      setViewerTarget(undefined);
    };

    hotReloadGuard.createStoriesViewerWithProvider({
      onExit,
      target: () => target
    }, {
      peers: cloneShownPeers(),
      archive: true
    });
  });

  return (target: HTMLElement | undefined) => {
    if(!canOpenStories()) return;
    setViewerTarget(target);
  };
}

function PeerTitleItem(props: {
  dialog: Dialog.dialog;
  cachedIsUnread: boolean;
  onIsUnreadChange: (isUnread: boolean) => void;
}) {
  const {PeerTitleTsx, rootScope} = useHotReloadGuard();

  const [isUnread] = createResource(() => props.dialog, (dialog) => rootScope.managers.appMessagesManager.isDialogUnread(dialog));

  createEffect(() => {
    if(isUnread.state !== 'ready') return;

    if(isUnread() !== props.cachedIsUnread) {
      props.onIsUnreadChange(isUnread());
    }
  });

  return <PeerTitleTsx class={props.cachedIsUnread ? styles.unreadPeerTitle : undefined} peerId={props.dialog.peerId!} limitSymbols={limitSymbols} />
};


function ArchiveAvatar(props: {
  storiesSegments?: StoriesSegments;
  ref: Ref<HTMLDivElement>;
}) {
  const {StoriesSegments} = useHotReloadGuard();

  const hasStories = createMemo(() => !!props.storiesSegments?.length);

  const {setStoriesSegments, storyDimensions, storiesCircle} = StoriesSegments({
    size: 54,
    colors: {}
  });

  createComputed(() => {
    setStoriesSegments(props.storiesSegments);
  });

  const padding = () => {
    const dims = storyDimensions();
    return dims ? dims.padding + 'px' : undefined;
  };

  return (
    <div
      class={`${styles.Media} row-media row-media-bigger dialog-avatar`}
      classList={{
        'archive-dialog-with-stories': hasStories(),
        [styles.hasStories]: hasStories()
      }}
      style={{
        'padding': padding()
      }}
      ref={props.ref}
    >
      {storiesCircle()}
      <div class={styles.MediaContent}>
        <IconTsx class={styles.MediaIcon} icon="archive_filled" />
      </div>
    </div>
  );
};

export default ArchiveDialog;
