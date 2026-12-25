import {createMemo, Show} from 'solid-js';
import {I18nTsx} from '@helpers/solid/i18n';
import {Message} from '@layer';
import {MyMessage} from '@appManagers/appMessagesManager';
import {LangPackKey} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import Button from '@components/buttonTsx';
import styles from '@components/sidebarRight/tabs/adminRecentActions/previewMessageButtons.module.scss';


export const PreviewMessageButtons = (props: {
  channelId: ChatId;
  added?: Message;
  removed?: Message;

  addedKey?: LangPackKey;
  removedKey?: LangPackKey;
}) => {
  const {rootScope, appImManager, ChatType} = useHotReloadGuard();

  const getNonEmpty = (message?: Message) => message && (message._ === 'message' || message._ === 'messageService') ? message : undefined;

  const nonEmptyAdded = createMemo(() => getNonEmpty(props.added));
  const nonEmptyRemoved = createMemo(() => getNonEmpty(props.removed));
  const added = createMemo(() => {
    const message = nonEmptyAdded();
    return message && props.addedKey ? {message, key: props.addedKey} : undefined;
  });
  const removed = createMemo(() => {
    const message = nonEmptyRemoved();
    return message && props.removedKey ? {message, key: props.removedKey} : undefined;
  });

  const onClick = async(message: MyMessage) => {
    const newMessage = await rootScope.managers.appMessagesManager.saveLogsMessage(props.channelId.toPeerId(true), message);

    appImManager.setPeer({
      peerId: props.channelId.toPeerId(true),
      messages: [newMessage],
      type: ChatType.Static
    });
  };

  return (
    <Show when={nonEmptyAdded() || nonEmptyRemoved()}>
      <div class={styles.Container}>
        <Show when={added()}>
          {(item) => (
            <Button class={`interactable ${styles.Button} ${styles.added}`} onClick={() => onClick(item().message)}>
              <I18nTsx key={item().key} />
            </Button>
          )}
        </Show>
        <Show when={removed()}>
          {(item) => (
            <Button class={`interactable ${styles.Button} ${styles.removed}`} onClick={() => onClick(item().message)}>
              <I18nTsx key={item().key} />
            </Button>
          )}
        </Show>
      </div>
    </Show>
  );
};
