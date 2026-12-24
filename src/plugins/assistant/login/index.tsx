import {createSignal, Match, Show, Switch} from 'solid-js';
import Section from '@components/section';
import Button from '@components/buttonTsx';
import PasswordInputField from '@components/passwordInputField';
import type {ConnectState} from '@/plugins/assistant/api';
import type {Companion} from '@/plugins/assistant/companion';
import TextField from '@/plugins/assistant/textField';
import styles from '@/plugins/assistant/assistant.module.scss';

type PasswordState = Extract<ConnectState, {status: 'password'}>;

function PasswordForm(props: {companion: Companion, state: PasswordState}) {
  const [password, setPassword] = createSignal('');
  const submit = () => password() && props.companion.sendPassword(password());
  return (
    <>
      <p class={styles.text}>
        Your account has two-step verification, and Telegram asks for it on every new device. The companion uses the
        password once and does not keep it.
      </p>
      <TextField
        FieldClass={PasswordInputField}
        label={props.state.hint ? `Password (hint: ${props.state.hint})` : 'Password'}
        onInput={setPassword}
        onEnter={submit}
      />
      <Show when={props.state.wrong}>
        <p class={`${styles.text} ${styles.error}`} role="alert">Wrong password. Try again.</p>
      </Show>
      <Button primaryFilled onClick={submit}>Continue</Button>
    </>
  );
}

/** Connects the companion to the account open in this browser. */
export default function Login(props: {companion: Companion}) {
  const passwordState = () => {
    const state = props.companion.connecting();
    return state?.status === 'password' && state;
  };

  return (
    <Section name={<>Telegram</>}>
      <div class={styles.body}>
        <Switch fallback={
          <>
            <p class={styles.text}>
              The companion is your server that reads your chats. Connecting adds it to this Telegram account as a new
              device with full access. You can end it at any time in Settings &gt; Devices.
            </p>
            <Button primaryFilled onClick={() => void props.companion.connect()}>Connect this account</Button>
          </>
        }>
          <Match when={passwordState()}>
            {(state) => <PasswordForm companion={props.companion} state={state()} />}
          </Match>
          <Match when={props.companion.connecting()}>
            <p class={styles.text} role="status">Connecting…</p>
          </Match>
        </Switch>
        <Show when={props.companion.connecting()}>
          <Button primaryTransparent onClick={() => props.companion.cancelConnect()}>Cancel</Button>
        </Show>
      </div>
    </Section>
  );
}
