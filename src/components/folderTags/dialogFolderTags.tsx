import {Accessor, createMemo, createRenderEffect, createRoot, createSignal, For, getOwner, runWithOwner, Show, untrack} from 'solid-js';
import {insert} from 'solid-js/web';
import type {AnyDialog} from '@lib/storages/dialogs';
import type {MonoforumDialog} from '@lib/storages/monoforumDialogs';
import type {Middleware} from '@helpers/middleware';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import FolderTag, {FOLDER_TAG_MORE_COLOR} from '@components/folderTags/folderTag';
import {fitFolderTags, getFolderTagMoreText, measureFolderTag} from '@components/folderTags/layout';
import {
  getDialogFolderTags,
  getFolderTagColor,
  useChatListNarrow,
  useFolderTagFilters,
  useFolderTagsShown
} from '@stores/folderTags';

// Match `.has-folder-tags` in `_chatlist.scss` so the virtual list reserves the height CSS gives a tagged row.
export const DIALOG_WITH_FOLDER_TAGS_HEIGHT = 82;

// Match the avatar lane and end padding in `_chatlist.scss` so tag fitting uses the rendered row width.
const DIALOG_FOLDER_TAGS_INSET = 72 + 12;

const NOTHING_FITTED: ReturnType<typeof fitFolderTags> = {visible: 0, more: 0};

export type DialogFolderTagsContext = {
  filterId: number,
  width: Accessor<number>
};

export type DialogFolderTags = {
  setDialog: (dialog: AnyDialog | MonoforumDialog) => void,
  hasTags: Accessor<boolean>
};

export default function attachDialogFolderTags({
  listEl,
  after,
  context,
  middleware
}: {
  listEl: HTMLElement,
  after: HTMLElement,
  context: DialogFolderTagsContext,
  middleware: Middleware
}): DialogFolderTags {
  return createRoot((dispose) => {
    middleware.onClean(dispose);

    const shown = useFolderTagsShown();
    const filters = useFolderTagFilters();
    const narrow = useChatListNarrow();
    const [dialog, setDialog] = createSignal<AnyDialog | MonoforumDialog>(undefined, {equals: false});

    const tags = createMemo(() => {
      if(!shown() || narrow()) {
        return [];
      }

      const _dialog = dialog();
      return isDialog(_dialog) ? getDialogFolderTags(_dialog, filters(), context.filterId) : [];
    });

    const hasTags = createMemo(() => !!tags().length);

    // every row hears of a width change on every frame of a resize: a row with no tags, or whose tags still fit, runs nothing
    const fitted = createMemo<ReturnType<typeof fitFolderTags>>(() => {
      const _tags = tags();
      if(!_tags.length) {
        return NOTHING_FITTED;
      }

      const widths = _tags.map((filter) => measureFolderTag(filter.title));
      return fitFolderTags(widths, context.width() - DIALOG_FOLDER_TAGS_INSET);
    }, undefined, {
      equals: (prev, next) => prev?.visible === next.visible && prev?.more === next.more
    });

    const visibleTags = createMemo(() => tags().slice(0, fitted().visible));

    let container: HTMLElement;
    const mountContainer = () => {
      container = document.createElement('div');
      container.classList.add('dialog-folder-tags');
      after.after(container);
      insert(container, () => (
        <>
          <For each={visibleTags()}>
            {(filter) => <FolderTag color={getFolderTagColor(filter)} title={filter.title} />}
          </For>
          <Show when={fitted().more}>
            <FolderTag color={FOLDER_TAG_MORE_COLOR} dir="ltr">{getFolderTagMoreText(fitted().more)}</FolderTag>
          </Show>
        </>
      ));
    };

    // * owned by the root rather than by the effect, which would take the line's contents down
    // * with it the next time it runs
    const owner = getOwner();
    createRenderEffect(() => {
      const _hasTags = hasTags();
      listEl.classList.toggle('has-folder-tags', _hasTags);
      if(_hasTags && !container) {
        untrack(() => runWithOwner(owner, mountContainer));
      }
    });

    return {
      setDialog,
      hasTags
    };
  });
}
