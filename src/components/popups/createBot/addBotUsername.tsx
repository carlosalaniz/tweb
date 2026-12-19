import {BotUsernameSection, createBotUsername} from '@components/popups/createBot/botUsernameField';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import styles from '@components/popups/createBot/createBot.module.scss';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import getBotUsernameError from '@appManagers/utils/users/getBotUsernameError';
import {I18nTsx} from '@helpers/solid/i18n';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import type {AppManagers} from '@lib/managers';

function AddBotUsernamePopup(props: {botId: BotId, managers: AppManagers}) {
  const {managers} = props;
  const username = createBotUsername({additional: true, managers});

  const add = async() => {
    const fullUsername = username.username();
    try {
      if(await managers.appUsernamesManager.changeBotUsername(props.botId, fullUsername, true)) return true;
      toastNew({langPackKey: 'Error.AnError'});
      return false;
    } catch(err) {
      const error = getBotUsernameError(err as ApiError);
      if(error) {
        username.setServerError(error, fullUsername);
      } else {
        toastError(err as ApiError, 'add username error', managers);
      }

      return false;
    }
  };

  return (
    <PopupElement class={styles.popup} show managers={managers}>
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title><I18nTsx key="BotUsername.Add" /></PopupElement.Title>
      </PopupElement.Header>
      <PopupElement.Body>
        <BotUsernameSection username={username} label="Username" />
      </PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton
          preloader
          disabled={!username.isAvailable()}
          langKey="Add"
          callback={add}
        />
      </PopupElement.Footer>
    </PopupElement>
  );
}

// the opener's managers: the popup is the account's that asked for it, and not opened once it is leaving
export default function showAddBotUsernamePopup(props: {
  botId: BotId,
  managers: AppManagers,
  HotReloadGuard: typeof SolidJSHotReloadGuardProvider
}) {
  const {HotReloadGuard, ...rest} = props;
  createPopup(() => (
    <HotReloadGuard>
      <AddBotUsernamePopup {...rest} />
    </HotReloadGuard>
  ));
}
