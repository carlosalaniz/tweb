import {Match, Show, Switch} from 'solid-js';
import Section from '@components/section';
import Row from '@components/rowTsx';
import Button from '@components/buttonTsx';
import confirmationPopup from '@components/confirmationPopup';
import rootScope from '@lib/rootScope';
import type {CompanionAccount} from '@/plugins/assistant/api';
import createCompanion, {Companion} from '@/plugins/assistant/companion';
import Login from '@/plugins/assistant/login';
import Chats from '@/plugins/assistant/picker';
import styles from '@/plugins/assistant/assistant.module.scss';

function Connected(props: {companion: Companion, account: CompanionAccount}) {
  // tweb can have several accounts open; one's chats are not shown in another
  const isOpenAccount = () => +rootScope.myId === props.account.id;

  const disconnect = async() => {
    try {
      await confirmationPopup({
        title: 'Disconnect Telegram',
        description: 'The companion will be signed out of your account.',
        button: {langKey: 'Disconnect', isDanger: true}
      });
    } catch{
      return;
    }
    await props.companion.disconnect();
  };

  return (
    <>
      <Section name={<>Telegram</>}>
        <Show when={isOpenAccount()} fallback={
          <div class={styles.body}>
            <p class={styles.text}>
              The companion is connected to another account. Open that account to see its chats, or disconnect it.
            </p>
          </div>
        }>
          <Row>
            <Row.Icon icon="newprivate" noBackground />
            <Row.Title><span dir="auto">{props.account.name}</span></Row.Title>
            <Row.Subtitle>Connected</Row.Subtitle>
          </Row>
        </Show>
        <Row clickable={disconnect} color="danger">
          <Row.Icon icon="logout" noBackground />
          <Row.Title>Disconnect Telegram</Row.Title>
        </Row>
      </Section>
      <Show when={isOpenAccount()}>
        <Chats companion={props.companion} />
      </Show>
    </>
  );
}

export default function AssistantSettings() {
  const companion = createCompanion();
  const account = () => {
    const state = companion.state();
    return state?.status === 'connected' && state.account;
  };
  const needsLogin = () => !companion.hasAccess() || companion.state()?.status === 'signed_out';
  const error = () => {
    const state = companion.state();
    return companion.error() ?? (state && 'error' in state ? state.error : undefined);
  };

  return (
    <>
      <Show when={error()}>
        <Section>
          <div class={styles.body}>
            <p class={`${styles.text} ${styles.error}`} role="alert">{error()}</p>
            <Show when={!needsLogin()}>
              <Button primaryTransparent onClick={() => companion.refresh()}>Try again</Button>
            </Show>
          </div>
        </Section>
      </Show>
      <Switch>
        <Match when={needsLogin()}><Login companion={companion} /></Match>
        <Match when={account()}>{(account) => <Connected companion={companion} account={account()} />}</Match>
        <Match when={companion.state() && !error()}>
          <Section name={<>Telegram</>}>
            <div class={styles.body}><p class={styles.text} role="status">Connecting to Telegram…</p></div>
          </Section>
        </Match>
      </Switch>
    </>
  );
}
