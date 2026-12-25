import {Accessor, createMemo, createSignal, onCleanup, Show} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {Transition} from 'solid-transition-group';
import noop from '@helpers/noop';
import createMiddleware from '@helpers/solid/createMiddleware';
import {Dialog} from '@layer';
import {isDialog} from '@appManagers/utils/dialogs/isDialog';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {MyDialogFilter} from '@lib/storages/filters';
import {IconTsx} from '@components/iconTsx';
import extractEmojiFromFilterTitle from '@components/sidebarLeft/foldersSidebarContent/extractEmojiFromFilterTitle';
import FolderAnimatedIcon from '@components/sidebarLeft/foldersSidebarContent/folderAnimatedIcon';
import {getIconForFilter} from '@components/sidebarLeft/foldersSidebarContent/utils';
import showTooltip from '@components/tooltip';
import styles from '@components/searchableDropdownMenu/styles.module.scss';
import {addToFilter, highlightTextNodes, log, removeFromFilter, wrapFolderTitleInSpan} from '@components/addToFolderDropdownMenu/utils';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';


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


type UseToggleDialogInFilterArgs = {
  dialog: Accessor<Dialog.dialog>;
  isInFilter: (filter: MyDialogFilter) => boolean;
  onNewDialog: (dialog: Dialog.dialog) => void;
};

export const useToggleDialogInFilter = ({dialog, onNewDialog, isInFilter}: UseToggleDialogInFilterArgs) => {
  let hasRequestInProgress = false;

  return async(filter: MyDialogFilter) => {
    const managers = bindManagersToSession(rootScope.managers);
    if(hasRequestInProgress || !filter) return;

    const peerId = dialog().peerId;
    if(peerId === undefined) return;

    const unwrapped = unwrap(filter);

    hasRequestInProgress = true;

    try {
      await (isInFilter(filter) ? removeFromFilter(unwrapped, peerId) : addToFilter(unwrapped, peerId));
      const newDialog = await managers.dialogsStorage.getAnyDialog(peerId);
      if(!newDialog || !isDialog(newDialog)) return;
      onNewDialog(newDialog);
    } catch{} finally {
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
