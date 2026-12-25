import styles from '@components/popups/createBot/createBot.module.scss';
import {
  BOT_USERNAME_MAX_LENGTH,
  BOT_USERNAME_MIN_LENGTH,
  findBotUsernameEnding,
  FREE_BOT_USERNAME_ENDING,
  getPremiumBotUsernameEndings,
  wrapBotUsernameError,
  wrapBotUsernameHint
} from '@components/popups/createBot/botUsernameEndings';
import Section from '@components/section';
import SimpleFormField from '@components/simpleFormField';
import {I18nTsx} from '@helpers/solid/i18n';
import type {BotUsernameError} from '@appManagers/utils/users/getBotUsernameError';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import usePremium from '@stores/premium';
import type {AppManagers} from '@lib/managers';
import {i18n, LangPackKey} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createComputed, createMemo, createResource, createSignal, createUniqueId, on, onCleanup, Show} from 'solid-js';

const USERNAME_PREFIX = '@';
const USERNAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*$/;

type UsernameStatus =
  | {state: 'idle'}
  | {state: 'loading'}
  | {state: 'available'}
  | {state: 'error'}
  | {state: 'server'; error: BotUsernameError}
  | {state: 'invalid'; reason: 'tooShort' | 'tooLong' | 'invalidChars' | 'mustStartLetter'};

// The username a bot is created with, or (`additional`) a Premium one added to an existing bot. A new bot's gets
// 'bot' added unless it has an allowed ending of its own; an added one must have a Premium ending and gets nothing.
export function createBotUsername(options: {initial?: string, additional?: boolean, managers?: AppManagers}) {
  const {rootScope} = useHotReloadGuard();
  const managers = options.managers ?? bindManagersToSession(rootScope.managers);
  const [appConfig] = createResource(() => managers.apiManager.getAppConfig());
  const premiumEndings = createMemo(() => getPremiumBotUsernameEndings(appConfig()));
  const endings = createMemo(() => options.additional ? premiumEndings() : [FREE_BOT_USERNAME_ENDING, ...premiumEndings()]);
  const suffixToAdd = (value: string) => {
    return options.additional || findBotUsernameEnding(value, endings()) ? '' : FREE_BOT_USERNAME_ENDING;
  };

  const [value, setValue] = createSignal(options.initial?.replace(/^@+/, '') ?? '');
  const [status, setStatus] = createSignal<UsernameStatus>({state: 'idle'});
  const username = createMemo(() => value() + suffixToAdd(value()));

  const premium = usePremium();
  const validateLocally = (value: string, username: string, premium: boolean): UsernameStatus | undefined => {
    if(!value) return {state: 'idle'};
    if(!/^[a-zA-Z]/.test(value)) return {state: 'invalid', reason: 'mustStartLetter'};
    if(!USERNAME_REGEX.test(value)) return {state: 'invalid', reason: 'invalidChars'};
    if(username.length < BOT_USERNAME_MIN_LENGTH) return {state: 'invalid', reason: 'tooShort'};
    if(username.length > BOT_USERNAME_MAX_LENGTH) return {state: 'invalid', reason: 'tooLong'};
    const premiumEnding = findBotUsernameEnding(username, premiumEndings());
    if(options.additional && !premiumEnding && premiumEndings().length) {
      return {state: 'server', error: 'suffixMissing'};
    }
    // a Premium ending without Premium is turned down here already, as Telegram for iOS does
    if(premiumEnding && !premium) {
      return {state: 'server', error: 'premiumRequired'};
    }
  };

  // Premium taken meanwhile (by the link in the error) makes a Premium ending right without an edit
  createComputed(on([value, username, premium], ([value, username, premium]) => {
    const localStatus = validateLocally(value, username, premium);
    if(localStatus) {
      setStatus(localStatus);
      return;
    }

    setStatus({state: 'loading'});

    let cancelled = false;
    const timeout = self.setTimeout(async() => {
      const result = await managers.appBotsManager.checkUsername(username, options.additional);
      if(cancelled) return;

      if(result === 'available' || result === 'error') {
        setStatus({state: result});
      } else {
        setStatus({state: 'server', error: result});
      }
    }, 500);

    onCleanup(() => {
      cancelled = true;
      self.clearTimeout(timeout);
    });
  }));

  // an ending typed letter by letter passes through names too long with the 'bot' added meanwhile: the length is the
  // check's to refuse, not the field's
  const onInput = (input: string) => {
    setValue(input.replace(/[^a-zA-Z0-9_]/g, '').slice(0, BOT_USERNAME_MAX_LENGTH));
  };

  const wrapError = (error: BotUsernameError) => wrapBotUsernameError(error, {
    username: username(),
    endings: endings(),
    premiumEndings: premiumEndings(),
    additionalUsernamesLimit: appConfig()?.bot_additional_usernames_limit
  });

  const statusText = createMemo(() => {
    const s = status();
    let key: LangPackKey;
    switch(s.state) {
      case 'idle':
        return options.additional && premiumEndings().length ?
          wrapError('suffixMissing') :
          wrapBotUsernameHint(premiumEndings());
      case 'server':
        return wrapError(s.error);
      case 'loading': key = 'CreateBot.Username.Checking'; break;
      case 'available': key = 'CreateBot.Username.Available'; break;
      case 'error': key = 'CreateBot.Username.Error'; break;
      case 'invalid':
        switch(s.reason) {
          case 'tooShort': key = 'CreateBot.Username.TooShort'; break;
          case 'tooLong': key = 'CreateBot.Username.TooLong'; break;
          case 'mustStartLetter': key = 'CreateBot.Username.MustStartLetter'; break;
          case 'invalidChars': key = 'CreateBot.Username.InvalidChars'; break;
        }
        break;
    }

    return i18n(key);
  });

  return {
    value,
    onInput,
    username,
    suffixToAdd,
    status,
    statusText,
    isAvailable: () => status().state === 'available',
    // an answer to the create or add call itself, for the username it was made with
    setServerError: (error: BotUsernameError, forUsername: string) => {
      if(username() === forUsername) {
        setStatus({state: 'server', error});
      }
    }
  };
}

export type BotUsername = ReturnType<typeof createBotUsername>;

export function BotUsernameSection(props: {username: BotUsername, label: LangPackKey}) {
  // what is wrong with the name, or where it leads, is read with the field and as it changes
  const captionId = createUniqueId();
  const isError = () => {
    const state = props.username.status().state;
    return state === 'server' || state === 'invalid';
  };

  const statusClass = () => {
    const state = props.username.status().state;
    if(state === 'available') return styles.statusSuccess;
    if(isError()) return styles.statusError;
    if(state === 'loading') return styles.statusLoading;
  };

  return (
    <Section caption={
      <span id={captionId} aria-live="polite">
        <Show
          when={props.username.isAvailable()}
          fallback={
            <span class={statusClass()}>
              {props.username.statusText()}
            </span>
          }
        >
          <I18nTsx
            key="CreateBot.Link"
            args={[
              <span class={styles.linkInfoLink} dir="ltr">
                t.me/{props.username.username()}
              </span>
            ]}
          />
        </Show>
      </span>
    }>
      <SimpleFormField
        class={styles.usernameField}
        value={props.username.value()}
        onChange={props.username.onInput}
        isError={isError()}
      >
        <SimpleFormField.SideContent first last class={styles.usernameFieldHiddenPrefix}>
          {USERNAME_PREFIX}
        </SimpleFormField.SideContent>
        <SimpleFormField.Label active>
          <I18nTsx key={props.label} />
        </SimpleFormField.Label>
        <SimpleFormField.Input
          forceFieldValue
          class={styles.usernameInput}
          autocapitalize="off"
          autocomplete="off"
          spellcheck={false}
          aria-describedby={captionId}
        />
        <div class={styles.usernameOverlay}>
          <span class={styles.usernameOverlayPrefix}>{USERNAME_PREFIX}</span>
          <span class={styles.usernameOverlayValue}>{props.username.value()}</span>
          <span class={styles.usernameOverlaySuffix}>{props.username.suffixToAdd(props.username.value())}</span>
        </div>
      </SimpleFormField>
    </Section>
  );
}
