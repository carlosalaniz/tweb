import {For, Show} from 'solid-js';
import Section from '@components/section';
import Row from '@components/rowTsx';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {getSettingsPages} from '@/plugins/sdk/settingsMenu';

/** The Plugins screen: one row per registered plugin settings page. */
export default function PluginsTabContent() {
  const [tab] = useSuperTab();
  return (
    <Section>
      <For each={getSettingsPages()}>
        {(page) => (
          <Row clickable={() => tab.slider.createTab(page.tab).open()}>
            <Show when={page.icon}>
              <Row.Icon icon={page.icon!} />
            </Show>
            <Row.Title>{page.title}</Row.Title>
            <Show when={page.description}>
              <Row.Subtitle>{page.description}</Row.Subtitle>
            </Show>
          </Row>
        )}
      </For>
    </Section>
  );
}
