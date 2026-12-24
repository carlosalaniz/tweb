import {createMemo, createResource, createSignal, For, Show} from 'solid-js';
import Section from '@components/section';
import Row from '@components/rowTsx';
import Button from '@components/buttonTsx';
import type {CompanionChat} from '@/plugins/assistant/api';
import type {Companion} from '@/plugins/assistant/companion';
import TextField from '@/plugins/assistant/textField';
import styles from '@/plugins/assistant/assistant.module.scss';

const KINDS: Record<CompanionChat['type'], {icon: Icon, name: string}> = {
  user: {icon: 'user', name: 'Private chat'},
  bot: {icon: 'bots', name: 'Bot'},
  group: {icon: 'group', name: 'Group'},
  channel: {icon: 'channel', name: 'Channel'}
};

function describe(chat: CompanionChat) {
  return [
    KINDS[chat.type].name,
    chat.members && `${chat.members.toLocaleString()} ${chat.type === 'channel' ? 'subscribers' : 'members'}`,
    chat.archived && 'archived',
    chat.protected && 'content protected, cannot be indexed'
  ].filter(Boolean).join(' · ');
}

/** The chats the companion sees. Choosing among them comes with indexing. */
export default function Chats(props: {companion: Companion}) {
  // `refetch(true)` asks Telegram again; the first load may be the companion's cached list
  const [result, {refetch}] = createResource(async(_: true, {refetching}: {refetching: unknown}): Promise<{chats: CompanionChat[], error?: string}> => {
    try {
      return {chats: await props.companion.getChats(!!refetching)};
    } catch(err) {
      // the session may have been ended on the phone: show where it stands
      props.companion.refresh();
      return {chats: [], error: (err as Error).message};
    }
  });
  const [query, setQuery] = createSignal('');

  // `latest` keeps the old rows while a refresh runs, and does not suspend the tab
  const chats = () => result.latest?.chats ?? [];
  const shown = createMemo(() => {
    const text = query().trim().toLowerCase();
    if(!text) return chats();
    return chats().filter(({title, username}) => `${title} ${username ?? ''}`.toLowerCase().includes(text));
  });

  return (
    <Section name={<>Chats</>}>
      <div class={styles.body}>
        <Show when={!result.loading} fallback={<p class={styles.text} role="status">Loading chats…</p>}>
          <p class={styles.text} role="status">
            {result.latest?.error ?? `${shown().length} of ${chats().length} chats`}
          </p>
        </Show>
        <TextField label="Search chats" onInput={setQuery} />
        <Button primaryTransparent disabled={result.loading} onClick={() => void refetch(true)}>Refresh</Button>
      </div>
      <For each={shown()}>
        {(chat) => (
          <Row class={styles.chat}>
            <Row.Icon icon={KINDS[chat.type].icon} noBackground />
            <Row.Title><span dir="auto">{chat.title}</span></Row.Title>
            <Row.Subtitle>{describe(chat)}</Row.Subtitle>
          </Row>
        )}
      </For>
    </Section>
  );
}
