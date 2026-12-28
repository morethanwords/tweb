import {createSelector, onCleanup} from 'solid-js';
import {Dialog} from '@layer';
import I18n from '@lib/langPack';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {MyDialogFilter} from '@lib/storages/filters';
import {IconTsx} from '@components/iconTsx';
import SearchableDropdownMenu from '@components/searchableDropdownMenu';
import {createFolderItems, useToggleDialogInFilter, useTooltipHint} from '@components/addToFolderDropdownMenu/hooks';
import {fetchDialogFilters} from '@components/addToFolderDropdownMenu/utils';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';

if(import.meta.hot) import.meta.hot.accept();

type Props = {
  /** A folder is ticked when it has them all, and takes or drops them together. */
  dialogs: Dialog.dialog[];
  filters: MyDialogFilter[];
  currentFilter: () => number;
  onCleanup?: () => void;
  /** The folder has taken or dropped them: not when they do not fit, or the server refuses */
  onNewDialogs?: (dialogs: Dialog.dialog[]) => void;
};

const AddToFolderDropdownMenu = defineSolidElement({
  name: 'add-to-folder-dropdown-menu',
  component: (props: PassedProps<Props>, _, controls: {closeTooltip: () => void}) => {
    let infoIcon!: HTMLElement;
    const isInFilter = createSelector(
      () => props.dialogs,
      ({localId}: MyDialogFilter, dialogs) => localId !== undefined && !!dialogs?.length && dialogs.every((dialog) => getDialogIndex(dialog, getDialogIndexKey(localId)))
    );
    const toggleDialogInFilter = useToggleDialogInFilter({
      dialogs: () => props.dialogs,
      onNewDialogs: (newDialogs) => {
        props.dialogs = newDialogs;
        props.onNewDialogs?.(newDialogs);
      },
      isInFilter
    });
    const folderItems = createFolderItems({
      filters: () => props.filters,
      isInFilter,
      onToggle: toggleDialogInFilter,
      currentFilter: props.currentFilter
    });
    const {showHint, closeAndDisableTooltip} = useTooltipHint({pivot: () => infoIcon});
    controls.closeTooltip = closeAndDisableTooltip;
    onCleanup(() => props.onCleanup?.());
    return (
      <SearchableDropdownMenu
        element={props.element}
        items={folderItems()}
        onHint={showHint}
        hint={<IconTsx ref={infoIcon} icon="info" aria-hidden={false} aria-label={I18n.format('AddToFolderTip', true)} />}
      />
    );
  }
});

export {fetchDialogFilters};
export default AddToFolderDropdownMenu;
