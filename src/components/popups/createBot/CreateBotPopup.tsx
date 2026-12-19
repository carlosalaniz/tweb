import MediaHeader from '@components/mediaHeader';
import styles from '@components/popups/createBot/createBot.module.scss';
import {BotUsernameSection, createBotUsername} from '@components/popups/createBot/botUsernameField';
import PopupElement from '@components/popups/indexTsx';
import Section from '@components/section';
import SimpleFormField from '@components/simpleFormField';
import {createMutation} from '@helpers/solid/createMutation';
import {I18nTsx} from '@helpers/solid/i18n';
import type {BotUsernameError} from '@appManagers/utils/users/getBotUsernameError';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createMemo, createSignal} from 'solid-js';


const MAX_BOT_NAME_LENGTH = 128;

export type CreateBotPopupProps = {
  requestingPeerId: PeerId
  suggestedBotName?: string
  suggestedUsername?: string
  // a username error keeps the popup open and shows under the field
  onCreate: (data: {name: string; username: string}) => MaybePromise<boolean | BotUsernameError>
}

const CreateBotPopup = (props: CreateBotPopupProps) => {
  const {PeerTitleTsx, AvatarNewTsx} = useHotReloadGuard();

  const [show, setShow] = createSignal(true);
  const [botName, setBotName] = createSignal(props.suggestedBotName ?? '');
  const username = createBotUsername({initial: props.suggestedUsername});

  const trimmedName = createMemo(() => botName().trim());
  const nameError = createMemo(() => {
    const name = trimmedName();
    if(!name) return 'empty';
    if(name.length > MAX_BOT_NAME_LENGTH) return 'tooLong';
    return undefined;
  });

  const isValid = createMemo(() => !nameError() && username.isAvailable());

  const submitMutation = createMutation(async() => {
    if(!isValid()) return false;
    const fullUsername = username.username();
    const result = await props.onCreate({
      name: trimmedName(),
      username: fullUsername
    });
    if(typeof(result) === 'string') {
      username.setServerError(result, fullUsername);
      return false;
    }

    return result;
  });

  return (
    <PopupElement class={styles.popup} show={show()}>
      <PopupElement.Header floating>
        <PopupElement.CloseButton />
      </PopupElement.Header>
      <PopupElement.Body class={styles.popupBody}>
        <MediaHeader marginTop marginBottom>
          <MediaHeader.Sticker
            size={120}
            element={<AvatarNewTsx peerId={props.requestingPeerId} size={120} />}
          />
          <MediaHeader.Title>
            <I18nTsx key="CreateBot.Title" />
          </MediaHeader.Title>
          <MediaHeader.Subtitle color="secondary">
            <I18nTsx
              key="CreateBot.Description"
              args={[<PeerTitleTsx peerId={props.requestingPeerId} />]}
            />
          </MediaHeader.Subtitle>
        </MediaHeader>

        <Section caption="CreateBot.Name.Caption">
          <SimpleFormField
            value={botName()}
            onChange={setBotName}
            isError={!!nameError() && botName().length > 0}
          >
            <SimpleFormField.Label>
              <I18nTsx key="CreateBot.Name.Label" />
            </SimpleFormField.Label>
            <SimpleFormField.Input
              forceFieldValue
              maxLength={MAX_BOT_NAME_LENGTH}
            />
          </SimpleFormField>
        </Section>

        <BotUsernameSection username={username} label="CreateBot.Username.Label" />
      </PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton
          disabled={!isValid() || submitMutation.isPending()}
          langKey="CreateBot.Create"
          callback={() => submitMutation.mutateAsync()}
        />
      </PopupElement.Footer>
    </PopupElement>
  );
};

export default CreateBotPopup;
