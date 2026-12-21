import {createSelector, onCleanup} from 'solid-js';
import {Dialog} from '@layer';
import I18n from '@lib/langPack';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {MyDialogFilter} from '@lib/storages/filters';
import {IconTsx} from '@components/iconTsx';
import SearchableDropdownMenu from '@components/searchableDropdownMenu';
import {createFolderItems, useToggleDialogInFilter, useTooltipHint} from '@components/addToFolderDropdownMenu/hooks';
import {fetchDialogFilters} from '@components/addToFolderDropdownMenu/utils';

if(import.meta.hot) import.meta.hot.accept();

type Props = {
  dialog: Dialog.dialog;
  filters: MyDialogFilter[];
  currentFilter: () => number;
  onCleanup?: () => void;
  onNewDialog?: (dialog: Dialog.dialog) => void;
};

const AddToFolderDropdownMenu = defineSolidElement({
  name: 'add-to-folder-dropdown-menu',
  component: (props: PassedProps<Props>, _, controls: {closeTooltip: () => void}) => {
    let infoIcon!: HTMLElement;
    const isInFilter = createSelector(
      () => props.dialog,
      (filter: MyDialogFilter, dialog) => filter.localId !== undefined && !!dialog?.[`index_${filter.localId}`]
    );
    const toggleDialogInFilter = useToggleDialogInFilter({
      dialog: () => props.dialog,
      onNewDialog: (newDialog) => {
        props.dialog = newDialog;
        props.onNewDialog?.(newDialog);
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
